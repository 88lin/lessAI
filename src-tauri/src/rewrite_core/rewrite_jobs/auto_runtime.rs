use std::sync::atomic::Ordering;

use log::error;
use tauri::AppHandle;

use crate::{
    models::{AppSettings, RewriteMode, RewriteUnitStatus, RunningState},
    rewrite_job_state::finalize_auto_session,
    session_access::{access_current_session, CurrentSessionRequest},
    state::{AppState, JobControl},
};

use super::auto_state::{finish_auto_loop, remove_in_flight_batch, AutoLoopStop, AutoTaskJoin};
use super::support::RewriteProgressEvent;
use super::{
    auto_running_state, emit_rewrite_progress, in_flight_batch_count,
    snapshot_running_indices_from_batches,
};

enum AutoLoopFailure<'a> {
    Session,
    Batch(&'a [String]),
}

pub(super) struct AutoLoopRuntime<'a> {
    app: &'a AppHandle,
    state: &'a AppState,
    session_id: &'a str,
    job: &'a JobControl,
    total_units: usize,
    max_concurrency: usize,
    completed_units: usize,
    tasks: tokio::task::JoinSet<AutoTaskJoin>,
    in_flight_batches: Vec<Vec<String>>,
}

impl<'a> AutoLoopRuntime<'a> {
    pub(super) fn new(
        app: &'a AppHandle,
        state: &'a AppState,
        session_id: &'a str,
        job: &'a JobControl,
        max_concurrency: usize,
    ) -> Self {
        Self {
            app,
            state,
            session_id,
            job,
            total_units: 0,
            max_concurrency,
            completed_units: 0,
            tasks: tokio::task::JoinSet::new(),
            in_flight_batches: Vec::new(),
        }
    }

    pub(super) fn set_progress_baseline(&mut self, total_units: usize, completed_units: usize) {
        self.total_units = total_units;
        self.completed_units = completed_units.min(total_units);
    }

    pub(super) fn apply_settings(&mut self, settings: &AppSettings) {
        self.max_concurrency = settings.max_concurrency.max(1);
    }

    pub(super) fn emit_progress(&self) -> Result<(), String> {
        self.emit_current_progress()
    }

    pub(super) fn is_cancelled(&self) -> bool {
        self.job.cancelled.load(Ordering::SeqCst)
    }

    pub(super) fn is_paused(&self) -> bool {
        self.job.paused.load(Ordering::SeqCst)
    }

    pub(super) fn has_capacity(&self) -> bool {
        self.in_flight_batches.len() < self.max_concurrency
    }

    pub(super) fn has_in_flight_batches(&self) -> bool {
        !self.in_flight_batches.is_empty()
    }

    pub(super) fn start_batch<Spawn>(
        &mut self,
        batch_indices: Vec<String>,
        spawn: Spawn,
    ) -> Result<(), String>
    where
        Spawn: FnOnce(&mut tokio::task::JoinSet<AutoTaskJoin>),
    {
        self.in_flight_batches.push(batch_indices);
        spawn(&mut self.tasks);
        self.emit_current_progress()
    }

    pub(super) fn remove_batch(&mut self, indices: &[String]) -> Result<(), String> {
        remove_in_flight_batch(&mut self.in_flight_batches, indices)
    }

    pub(super) fn in_flight_batches(&self) -> &[Vec<String>] {
        &self.in_flight_batches
    }

    pub(super) fn tasks_mut(&mut self) -> &mut tokio::task::JoinSet<AutoTaskJoin> {
        &mut self.tasks
    }

    pub(super) fn record_completed_progress(&mut self, unit_count: usize) -> Result<(), String> {
        self.completed_units = self.completed_units.saturating_add(unit_count);
        self.emit_current_progress()
    }

    pub(super) fn cancel(&mut self) -> Result<(), String> {
        self.finish(AutoLoopStop::Cancelled)
    }

    pub(super) fn session_result<T>(&mut self, result: Result<T, String>) -> Result<T, String> {
        self.resolve_result(result, AutoLoopFailure::Session)
    }

    pub(super) fn batch_result<T>(
        &mut self,
        indices: &[String],
        result: Result<T, String>,
    ) -> Result<T, String> {
        self.resolve_result(result, AutoLoopFailure::Batch(indices))
    }

    pub(super) fn settled_batch_error<T>(&mut self, error: String) -> Result<T, String> {
        match self.finish(AutoLoopStop::SettledFailure(error.clone())) {
            Ok(()) => {
                error!(
                    "已落库批次失败处理器意外返回 Ok：原错误={error}。已降级为通用错误避免 panic。"
                );
                Err("自动任务异常终止，请刷新页面重试。".to_string())
            }
            Err(error) => Err(error),
        }
    }

    fn finish(&mut self, stop: AutoLoopStop<'_>) -> Result<(), String> {
        finish_auto_loop(
            self.app,
            self.state,
            self.session_id,
            &mut self.tasks,
            &mut self.in_flight_batches,
            stop,
        )
    }

    pub(super) fn finish_successfully(&mut self) -> Result<(), String> {
        match finalize_auto_session(self.app, self.state, self.session_id) {
            Ok(RunningState::Failed) => {
                let summary = partial_failure_summary(self.app, self.state, self.session_id)
                    .unwrap_or_else(|_| {
                        "部分片段改写失败，其余已完成片段已保留，可对失败片段重试。".to_string()
                    });
                Err(summary)
            }
            Ok(_) => Ok(()),
            Err(error) => self.session_result(Err(error)),
        }
    }

    fn emit_current_progress(&self) -> Result<(), String> {
        emit_auto_progress(
            self.app,
            self.session_id,
            self.completed_units,
            &self.in_flight_batches,
            self.total_units,
            self.job,
            self.max_concurrency,
        )
    }

    fn resolve_result<T>(
        &mut self,
        result: Result<T, String>,
        failure: AutoLoopFailure<'_>,
    ) -> Result<T, String> {
        run_with_auto_failure(result, |error| match failure {
            AutoLoopFailure::Session => self.finish(AutoLoopStop::SessionFailed(error)),
            AutoLoopFailure::Batch(rewrite_unit_ids) => self.finish(AutoLoopStop::BatchFailed {
                rewrite_unit_ids,
                error,
            }),
        })
    }
}

fn run_with_auto_failure<T, Handle>(result: Result<T, String>, handle: Handle) -> Result<T, String>
where
    Handle: FnOnce(String) -> Result<(), String>,
{
    match result {
        Ok(value) => Ok(value),
        Err(error) => match handle(error.clone()) {
            Ok(()) => {
                error!(
                    "自动改写失败处理器意外返回 Ok：原错误={error}。已降级为通用错误避免 panic。"
                );
                Err("自动任务异常终止，请刷新页面重试。".to_string())
            }
            Err(error) => Err(error),
        },
    }
}

fn partial_failure_summary(
    app: &AppHandle,
    state: &AppState,
    session_id: &str,
) -> Result<String, String> {
    access_current_session(
        CurrentSessionRequest::stored(app, state, session_id),
        |session| {
            let failed_units = session
                .rewrite_units
                .iter()
                .filter(|unit| unit.status == RewriteUnitStatus::Failed)
                .collect::<Vec<_>>();
            let first_error = failed_units
                .iter()
                .filter_map(|unit| unit.error_message.as_deref())
                .find(|msg| !msg.trim().is_empty())
                .unwrap_or("未知错误");
            Ok(format!(
                "部分片段改写失败（失败 {} 个，其余已完成片段已保留）。首个错误：{first_error}。可对失败片段点击“重试”，或再次开始自动批处理补跑失败片段。",
                failed_units.len()
            ))
        },
    )
}

fn emit_auto_progress(
    app: &AppHandle,
    session_id: &str,
    completed_units: usize,
    in_flight_batches: &[Vec<String>],
    total_units: usize,
    job: &JobControl,
    max_concurrency: usize,
) -> Result<(), String> {
    emit_rewrite_progress(
        app,
        RewriteProgressEvent {
            session_id,
            completed_units,
            in_flight: in_flight_batch_count(in_flight_batches),
            running_unit_ids: snapshot_running_indices_from_batches(in_flight_batches),
            total_units,
            mode: RewriteMode::Auto,
            running_state: auto_running_state(job),
            max_concurrency,
        },
    )
}

#[cfg(test)]
#[path = "auto_runtime_tests.rs"]
mod tests;
