<?php

namespace Inspirium\Http\Controllers;

use Carbon\Carbon;
use Illuminate\Support\Facades\Auth;
use Inspirium\Models\HumanResources\Employee;
use Inspirium\TaskManagement\Models\Task;

/**
 * Pojednostavljena stranica zadataka (/zadaci).
 * Samo čita podatke; sve akcije idu kroz postojeći /api/task API.
 */
class TaskBoardController extends Controller {

	public function getIndex() {
		$user = Auth::user();

		return view('zadaci', [
			'boot' => [
				'csrfToken' => csrf_token(),
				'me'        => $this->person($user),
			],
		]);
	}

	public function getOverview() {
		$user = Auth::user();
		$since = Carbon::now()->subDays(30);

		$mine = $this->query()
			->where('assignee_id', $user->id)
			->where($this->recent($since))
			->get();

		$sent = $this->query()
			->where('assigner_id', $user->id)
			->where('assignee_id', '!=', $user->id)
			->where($this->recent($since))
			->get();

		$team = collect();
		if ($user->department_id) {
			$team = $this->query()
				->where('department_id', $user->department_id)
				->where($this->recent($since))
				->get();
		}

		$employees = Employee::with('department')
			->orderBy('first_name')
			->orderBy('last_name')
			->get()
			->map(function (Employee $e) {
				return $this->person($e);
			});

		return response()->json([
			'me'        => $this->person($user),
			'mine'      => $mine->map(function ($t) { return $this->task($t); })->values(),
			'sent'      => $sent->map(function ($t) { return $this->task($t); })->values(),
			'team'      => $team->map(function ($t) { return $this->task($t); })->values(),
			'employees' => $employees,
		]);
	}

	private function query() {
		return Task::without('documents')
			->with([
				'assigner.department',
				'assignee.department',
				'thread' => function ($q) {
					$q->without('messages')->withCount('messages');
				},
			])
			->withCount('documents')
			->whereNotNull('assignee_id')
			->orderBy('created_at', 'desc');
	}

	/** Otvoreni zadaci + završeni/odbijeni u zadnjih 30 dana. */
	private function recent(Carbon $since) {
		return function ($q) use ($since) {
			$q->whereIn('status', ['new', 'accepted'])
			  ->orWhere('updated_at', '>=', $since);
		};
	}

	private function task(Task $t) {
		return [
			'id'          => $t->id,
			'name'        => $t->name,
			'type'        => (int) $t->type,
			'type_title'  => $this->typeTitle((int) $t->type),
			'status'      => $t->status,
			'status_info' => $t->status_info,
			'priority'    => $t->priority ?: 'low',
			'description' => $t->description,
			'deadline'    => $t->deadline ? Carbon::parse($t->deadline)->toDateString() : null,
			'created_at'  => optional($t->created_at)->toIso8601String(),
			'updated_at'  => optional($t->updated_at)->toIso8601String(),
			'assigner'    => $this->person($t->assigner),
			'assignee'    => $this->person($t->assignee),
			'thread_id'   => optional($t->thread)->id,
			'messages'    => (int) optional($t->thread)->messages_count,
			'files'       => (int) $t->documents_count,
			'link'        => url('task/show/' . $t->id),
			'related_link'=> $t->related_link,
		];
	}

	private function typeTitle(int $type) {
		return [
			1 => 'Proposition task',
			2 => 'Assignment',
			3 => 'Approval Request',
			4 => 'Proposition task',
			5 => 'Proposition Approval',
			6 => 'Task order',
		][$type] ?? '';
	}

	private function person($e) {
		if (!$e) {
			return null;
		}

		return [
			'id'         => $e->id,
			'name'       => trim($e->name),
			'image'      => $e->image,
			'department' => $e->department ? $e->department->name : '',
			'department_id' => $e->department_id,
		];
	}
}
