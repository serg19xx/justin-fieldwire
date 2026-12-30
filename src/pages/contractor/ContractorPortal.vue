<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/core/stores/auth'
import {
  fetchContractorWorkspace,
  contractorPlanDownloadUrl,
  uploadContractorTaskPhoto,
  createContractorRequest,
  markContractorTaskReadyForInspection,
  type ContractorPlanFolder,
  type ContractorPortalTask,
  type ContractorPortalWorkspace,
} from '@/core/utils/task-access-key-api'
import { api } from '@/core/utils/api'
import { formatBackendTaskStatus } from '@/core/utils/task-role-ux'

const router = useRouter()
const authStore = useAuthStore()

const isLoading = ref(true)
const errorMessage = ref('')
const successMessage = ref('')
const workspace = ref<ContractorPortalWorkspace | null>(null)
const photoUrls = ref<Record<number, string>>({})
const activeTab = ref<'tasks' | 'calendar' | 'requests' | 'plans'>('tasks')
const selectedTaskId = ref<number | null>(null)
const isUploadingPhoto = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)
const cameraInputRef = ref<HTMLInputElement | null>(null)
const isMarkingReady = ref(false)
const isSubmittingRequest = ref(false)
const requestForm = ref({
  title: '',
  details: '',
  needed_by: '',
  urgent: false,
})

const tasks = computed(() => {
  const list = workspace.value?.tasks
  if (list && list.length > 0) return list
  return workspace.value?.task ? [workspace.value.task] : []
})

const selectedTask = computed<ContractorPortalTask | null>(() => {
  if (!tasks.value.length) return null
  const id = selectedTaskId.value
  return tasks.value.find((t) => t.id === id) || tasks.value[0] || null
})

const selectedTaskPhotos = computed(() => {
  const taskId = selectedTask.value?.id
  if (!taskId || !workspace.value) return []
  return (workspace.value.field_photos || []).filter((p) => !p.task_id || p.task_id === taskId)
})

function taskStatusLabel(status: string | null | undefined): string {
  if (!status) return '—'
  return formatBackendTaskStatus(status)
}

function isTaskCompleted(status: string | null | undefined): boolean {
  return ['completed', 'done'].includes(String(status || ''))
}

function isTaskReadyForInspection(status: string | null | undefined): boolean {
  return String(status || '') === 'ready_for_inspection'
}

const canMarkReadyForInspection = computed(() => {
  const status = selectedTask.value?.status
  return !!selectedTask.value && !isTaskCompleted(status) && !isTaskReadyForInspection(status)
})

const calendarRows = computed(() => workspace.value?.calendar || tasks.value.map((t) => ({
  task_id: t.id,
  name: t.name,
  status: t.status,
  start_planned: t.start_planned,
  end_planned: t.end_planned,
  start_time: t.start_time,
  end_time: t.end_time,
  category: t.category,
})))

const planRows = computed(() => workspace.value?.plans || [])

const planFolderRoots = computed<ContractorPlanFolder[]>(() => workspace.value?.plan_folders || [])

const plansFolderStack = ref<ContractorPlanFolder[]>([])

const currentPlansFolder = computed<ContractorPlanFolder | null>(() => {
  if (plansFolderStack.value.length > 0) {
    return plansFolderStack.value[plansFolderStack.value.length - 1] || null
  }
  return null
})

const visiblePlanFolders = computed(() => {
  if (currentPlansFolder.value) return currentPlansFolder.value.children || []
  return planFolderRoots.value
})

const visiblePlanFiles = computed(() => {
  if (currentPlansFolder.value) return currentPlansFolder.value.files || []
  // Root: only show loose files if any folder-less files exist in flat list (normally none)
  return []
})

function openPlansFolder(folder: ContractorPlanFolder) {
  plansFolderStack.value = [...plansFolderStack.value, folder]
}

function plansGoUp() {
  if (plansFolderStack.value.length === 0) return
  plansFolderStack.value = plansFolderStack.value.slice(0, -1)
}

function plansGoRoot() {
  plansFolderStack.value = []
}

function plansBreadcrumbLabel(): string {
  if (plansFolderStack.value.length === 0) return 'All folders'
  return plansFolderStack.value.map((f) => f.name).join(' / ')
}

interface JobCalendarItem {
  key: string
  title: string
  start: string
  end: string | null
  allDay: boolean
  kind: 'event' | 'task'
  mine: boolean
  meta?: string | null
  location?: string | null
}

const calendarMonth = ref(new Date())

function toDateOnly(value: string | null | undefined): string | null {
  if (!value) return null
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

function formatMonthLabel(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function shiftMonth(delta: number) {
  const d = new Date(calendarMonth.value.getFullYear(), calendarMonth.value.getMonth() + delta, 1)
  calendarMonth.value = d
}

const jobCalendarItems = computed<JobCalendarItem[]>(() => {
  const items: JobCalendarItem[] = []
  const job = workspace.value?.job_calendar
  for (const event of job?.events || []) {
    const start = toDateOnly(event.start_at)
    if (!start) continue
    items.push({
      key: `event-${event.id}`,
      title: event.title,
      start,
      end: toDateOnly(event.end_at),
      allDay: !!event.all_day,
      kind: 'event',
      mine: false,
      meta: event.requires_presence ? 'Requires presence' : 'Project event',
      location: event.location || null,
    })
  }
  for (const task of job?.tasks || []) {
    const start = toDateOnly(task.start_planned)
    if (!start) continue
    items.push({
      key: `task-${task.id}`,
      title: task.name,
      start,
      end: toDateOnly(task.end_planned),
      allDay: true,
      kind: 'task',
      mine: !!task.mine,
      meta: [task.status, task.category].filter(Boolean).join(' · ') || null,
    })
  }
  // Fallback: assigned tasks if job_calendar missing (older API)
  if (items.length === 0) {
    for (const row of calendarRows.value) {
      const start = toDateOnly(row.start_planned)
      if (!start) continue
      items.push({
        key: `mine-${row.task_id}`,
        title: row.name,
        start,
        end: toDateOnly(row.end_planned),
        allDay: true,
        kind: 'task',
        mine: true,
        meta: [row.status, row.category].filter(Boolean).join(' · ') || null,
      })
    }
  }
  return items.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title))
})

const monthCells = computed(() => {
  const year = calendarMonth.value.getFullYear()
  const month = calendarMonth.value.getMonth()
  const first = new Date(year, month, 1)
  const startPad = first.getDay() // 0 Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells: Array<{ day: number | null; dateKey: string | null; hasItems: boolean; hasMine: boolean }> = []
  for (let i = 0; i < startPad; i++) {
    cells.push({ day: null, dateKey: null, hasItems: false, hasMine: false })
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const dayItems = jobCalendarItems.value.filter((item) => {
      const end = item.end || item.start
      return dateKey >= item.start && dateKey <= end
    })
    cells.push({
      day,
      dateKey,
      hasItems: dayItems.length > 0,
      hasMine: dayItems.some((i) => i.mine),
    })
  }
  return cells
})

const selectedCalendarDay = ref<string | null>(null)

/** List under the month grid: only this contractor's tasks (not other job tasks/events). */
const selectedDayItems = computed(() => {
  const mineOnly = jobCalendarItems.value.filter((item) => item.mine)
  const key = selectedCalendarDay.value
  if (!key) {
    const year = calendarMonth.value.getFullYear()
    const month = calendarMonth.value.getMonth()
    const monthStart = `${year}-${String(month + 1).padStart(2, '0')}-01`
    const monthEnd = `${year}-${String(month + 1).padStart(2, '0')}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, '0')}`
    return mineOnly.filter((item) => {
      const end = item.end || item.start
      return end >= monthStart && item.start <= monthEnd
    })
  }
  return mineOnly.filter((item) => {
    const end = item.end || item.start
    return key >= item.start && key <= end
  })
})

/** Day detail for calendar chips when a day is selected (events + other job items). */
const selectedDaySchedule = computed(() => {
  const key = selectedCalendarDay.value
  if (!key) return [] as JobCalendarItem[]
  return jobCalendarItems.value.filter((item) => {
    if (item.mine) return false
    const end = item.end || item.start
    return key >= item.start && key <= end
  })
})

function selectCalendarDay(dateKey: string | null) {
  selectedCalendarDay.value = dateKey
}

async function loadWorkspace() {
  isLoading.value = true
  errorMessage.value = ''
  try {
    workspace.value = await fetchContractorWorkspace()
    selectedTaskId.value = workspace.value.task?.id ?? workspace.value.tasks?.[0]?.id ?? null
    // Start inside Home when it is the only root folder.
    const roots = workspace.value.plan_folders || []
    if (roots.length === 1 && (roots[0].name || '').toLowerCase() === 'home') {
      plansFolderStack.value = [roots[0]]
    } else {
      plansFolderStack.value = []
    }
    await loadPhotoPreviews()
  } catch (e: unknown) {
    const err = e as { response?: { data?: { message?: string } } }
    errorMessage.value = err.response?.data?.message || 'Failed to load task access'
  } finally {
    isLoading.value = false
  }
}

async function loadPhotoPreviews() {
  const photos = workspace.value?.field_photos || []
  for (const photo of photos) {
    try {
      const res = await api.get(`/api/v1/contractor-portal/field-photos/${photo.id}/download`, {
        responseType: 'blob',
      })
      photoUrls.value[photo.id] = URL.createObjectURL(res.data)
    } catch {
      photoUrls.value[photo.id] = ''
    }
  }
}

async function openPlan(fileId: number, preview: boolean) {
  try {
    const res = await api.get(contractorPlanDownloadUrl(fileId, preview), { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    window.open(url, '_blank', 'noopener,noreferrer')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch {
    errorMessage.value = 'Failed to open plan file'
  }
}

function openGalleryPicker() {
  fileInputRef.value?.click()
}

function openCameraPicker() {
  cameraInputRef.value?.click()
}

async function onPhotoSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !selectedTask.value) return

  isUploadingPhoto.value = true
  errorMessage.value = ''
  successMessage.value = ''
  try {
    await uploadContractorTaskPhoto(selectedTask.value.id, file, { slot: 'after' })
    successMessage.value = 'Photo added'
    const keepTaskId = selectedTask.value.id
    await loadWorkspace()
    selectedTaskId.value = keepTaskId
  } catch (e: unknown) {
    const err = e as { response?: { data?: { message?: string } }; message?: string }
    errorMessage.value = err.response?.data?.message || err.message || 'Failed to upload photo'
  } finally {
    isUploadingPhoto.value = false
  }
}

async function markReadyForInspection() {
  if (!selectedTask.value || !canMarkReadyForInspection.value) return

  isMarkingReady.value = true
  errorMessage.value = ''
  successMessage.value = ''
  try {
    await markContractorTaskReadyForInspection(selectedTask.value.id)
    successMessage.value = 'Task marked Ready For Inspection. The project manager will come check it.'
    const keepTaskId = selectedTask.value.id
    await loadWorkspace()
    selectedTaskId.value = keepTaskId
  } catch (e: unknown) {
    const err = e as { response?: { data?: { message?: string } }; message?: string }
    errorMessage.value = err.response?.data?.message || err.message || 'Failed to update status'
  } finally {
    isMarkingReady.value = false
  }
}

async function submitRequest() {
  const title = requestForm.value.title.trim()
  const details = requestForm.value.details.trim()
  if (!title || !details) return

  isSubmittingRequest.value = true
  errorMessage.value = ''
  successMessage.value = ''
  try {
    await createContractorRequest({
      title,
      details,
      needed_by: requestForm.value.needed_by || null,
      urgent: requestForm.value.urgent,
    })
    successMessage.value = 'Request sent to the project team'
    requestForm.value = { title: '', details: '', needed_by: '', urgent: false }
    await loadWorkspace()
    activeTab.value = 'requests'
  } catch (e: unknown) {
    const err = e as { response?: { data?: { message?: string } }; message?: string }
    errorMessage.value = err.response?.data?.message || err.message || 'Failed to send request'
  } finally {
    isSubmittingRequest.value = false
  }
}

async function logout() {
  await authStore.logout()
  router.replace('/login')
}

onMounted(() => {
  void loadWorkspace()
})
</script>

<template>
  <div class="min-h-screen bg-slate-50">
    <header class="bg-emerald-800 text-white px-4 py-3 flex items-center justify-between">
      <div>
        <p class="text-xs uppercase tracking-wide text-emerald-100">Contractor access</p>
        <h1 class="text-lg font-semibold">
          {{ workspace?.project?.name || workspace?.task.project_name || 'Project' }}
        </h1>
        <p v-if="workspace?.contractor?.name" class="text-sm text-emerald-100">
          {{ workspace.contractor.name }}
          <span v-if="workspace.contractor.trade"> · {{ workspace.contractor.trade }}</span>
        </p>
      </div>
      <button
        type="button"
        class="px-3 py-1.5 text-sm rounded-md bg-emerald-700 hover:bg-emerald-600"
        @click="logout"
      >
        Sign out
      </button>
    </header>

    <main class="max-w-3xl mx-auto px-4 py-6 space-y-4">
      <div v-if="isLoading" class="text-sm text-gray-500">Loading…</div>
      <div v-else-if="errorMessage && !workspace" class="p-3 bg-red-50 text-red-700 rounded-md text-sm">
        {{ errorMessage }}
      </div>
      <template v-else-if="workspace">
        <p v-if="workspace.key_expires_at" class="text-xs text-amber-700">
          Access key expires: {{ workspace.key_expires_at }}
        </p>
        <p v-if="errorMessage" class="p-3 bg-red-50 text-red-700 rounded-md text-sm">{{ errorMessage }}</p>
        <p v-if="successMessage" class="p-3 bg-emerald-50 text-emerald-800 rounded-md text-sm">
          {{ successMessage }}
        </p>

        <div class="flex gap-2">
          <button
            type="button"
            class="px-3 py-1.5 text-sm rounded-md border"
            :class="activeTab === 'tasks' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-gray-700 border-gray-300'"
            @click="activeTab = 'tasks'"
          >
            Tasks ({{ tasks.length }})
          </button>
          <button
            type="button"
            class="px-3 py-1.5 text-sm rounded-md border"
            :class="activeTab === 'calendar' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-gray-700 border-gray-300'"
            @click="activeTab = 'calendar'"
          >
            Calendar
          </button>
          <button
            type="button"
            class="px-3 py-1.5 text-sm rounded-md border"
            :class="activeTab === 'requests' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-gray-700 border-gray-300'"
            @click="activeTab = 'requests'"
          >
            Requests ({{ (workspace.requests || []).length }})
          </button>
          <button
            type="button"
            class="px-3 py-1.5 text-sm rounded-md border"
            :class="activeTab === 'plans' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-gray-700 border-gray-300'"
            @click="activeTab = 'plans'"
          >
            Plans ({{ planRows.length }})
          </button>
        </div>

        <template v-if="activeTab === 'tasks'">
          <section class="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <ul class="divide-y divide-gray-100">
              <li v-for="task in tasks" :key="task.id">
                <button
                  type="button"
                  class="w-full text-left px-4 py-3 hover:bg-gray-50"
                  :class="selectedTask?.id === task.id ? 'bg-emerald-50' : ''"
                  @click="selectedTaskId = task.id"
                >
                  <div class="font-medium text-gray-900">{{ task.name }}</div>
                  <div class="text-xs text-gray-500 mt-0.5">
                    {{ taskStatusLabel(task.status) }}
                    <span v-if="task.start_planned"> · {{ task.start_planned }}</span>
                    <span v-if="task.end_planned"> → {{ task.end_planned }}</span>
                  </div>
                </button>
              </li>
            </ul>
          </section>

          <section v-if="selectedTask" class="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
            <h2 class="text-xl font-semibold text-gray-900">{{ selectedTask.name }}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-gray-700">
              <p v-if="selectedTask.address">
                <span class="text-gray-500">Address:</span> {{ selectedTask.address }}
              </p>
              <p v-if="selectedTask.category">
                <span class="text-gray-500">Category:</span> {{ selectedTask.category }}
              </p>
              <p>
                <span class="text-gray-500">Dates:</span>
                {{ selectedTask.start_planned || '—' }}
                <span v-if="selectedTask.end_planned"> → {{ selectedTask.end_planned }}</span>
              </p>
              <p><span class="text-gray-500">Status:</span> {{ taskStatusLabel(selectedTask.status) }}</p>
            </div>
            <p
              v-if="selectedTask.notes"
              class="text-sm text-gray-700 whitespace-pre-wrap border-t border-gray-100 pt-3 mt-3"
            >
              {{ selectedTask.notes }}
            </p>
            <div
              v-if="isTaskReadyForInspection(selectedTask.status)"
              class="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2"
            >
              <p class="text-sm font-medium text-emerald-900">Ready For Inspection · waiting for the project manager</p>
            </div>
            <div v-else-if="canMarkReadyForInspection" class="mt-3">
              <button
                type="button"
                class="w-full sm:w-auto px-4 py-2.5 text-sm font-semibold rounded-lg bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50"
                :disabled="isMarkingReady"
                @click="markReadyForInspection"
              >
                {{ isMarkingReady ? 'Updating…' : 'Ready For Inspection' }}
              </button>
              <p class="text-xs text-gray-500 mt-1.5">
                Use this when the work is done and the project manager needs to come check it.
              </p>
            </div>
          </section>

          <section class="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h3 class="text-base font-medium text-gray-900">Task materials (photos)</h3>
              <div class="flex gap-2">
                <button
                  type="button"
                  class="px-3 py-2 text-sm rounded-md bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50"
                  :disabled="!selectedTask || isUploadingPhoto"
                  @click="openCameraPicker"
                >
                  {{ isUploadingPhoto ? 'Uploading…' : 'Take photo' }}
                </button>
                <button
                  type="button"
                  class="px-3 py-2 text-sm rounded-md border border-emerald-700 text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                  :disabled="!selectedTask || isUploadingPhoto"
                  @click="openGalleryPicker"
                >
                  Add from gallery
                </button>
              </div>
            </div>
            <input
              ref="cameraInputRef"
              type="file"
              accept="image/*"
              capture="environment"
              class="hidden"
              @change="onPhotoSelected"
            />
            <input
              ref="fileInputRef"
              type="file"
              accept="image/*"
              class="hidden"
              @change="onPhotoSelected"
            />
            <p class="text-xs text-gray-500">JPG/PNG/WebP up to 5MB. Photos are saved on this task.</p>
            <p v-if="selectedTaskPhotos.length === 0" class="text-sm text-gray-500">
              No field photos for this task yet.
            </p>
            <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <figure
                v-for="photo in selectedTaskPhotos"
                :key="photo.id"
                class="border border-gray-100 rounded-md overflow-hidden bg-gray-50"
              >
                <img
                  v-if="photoUrls[photo.id]"
                  :src="photoUrls[photo.id]"
                  :alt="photo.original_name || 'Photo'"
                  class="w-full h-48 object-cover"
                />
                <div v-else class="h-48 flex items-center justify-center text-xs text-gray-400">
                  Preview unavailable
                </div>
                <figcaption class="px-2 py-1.5 text-xs text-gray-600">
                  {{ photo.slot || 'photo' }}
                  <span v-if="photo.work_date"> · {{ photo.work_date }}</span>
                  <span v-if="photo.original_name"> · {{ photo.original_name }}</span>
                </figcaption>
              </figure>
            </div>
          </section>
        </template>

        <section v-else-if="activeTab === 'calendar'" class="space-y-4">
          <div class="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div class="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-2">
              <div>
                <h2 class="text-base font-medium text-gray-900">Job calendar</h2>
                <p class="text-xs text-gray-500 mt-1">
                  Month view shows site schedule. The list below is only your assigned tasks.
                </p>
              </div>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="px-2 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50"
                  @click="shiftMonth(-1)"
                >
                  Prev
                </button>
                <button
                  type="button"
                  class="px-2 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50"
                  @click="shiftMonth(1)"
                >
                  Next
                </button>
              </div>
            </div>
            <div class="px-4 py-2 text-sm font-medium text-gray-800">{{ formatMonthLabel(calendarMonth) }}</div>
            <div class="px-3 pb-3">
              <div class="grid grid-cols-7 gap-1 text-[10px] text-center text-gray-500 mb-1">
                <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
              </div>
              <div class="grid grid-cols-7 gap-1">
                <button
                  v-for="(cell, idx) in monthCells"
                  :key="idx"
                  type="button"
                  class="h-10 rounded text-sm border"
                  :disabled="!cell.day"
                  :class="[
                    !cell.day ? 'border-transparent bg-transparent' : 'border-gray-200 bg-white',
                    cell.dateKey && selectedCalendarDay === cell.dateKey ? 'ring-2 ring-emerald-600' : '',
                    cell.hasMine ? 'bg-emerald-50 border-emerald-300 font-semibold text-emerald-900' : '',
                    cell.hasItems && !cell.hasMine ? 'bg-slate-50 border-slate-300' : '',
                  ]"
                  @click="cell.dateKey && selectCalendarDay(cell.dateKey)"
                >
                  {{ cell.day || '' }}
                </button>
              </div>
              <div class="mt-2 flex flex-wrap gap-3 text-[11px] text-gray-600">
                <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-emerald-200 border border-emerald-400"></span> Your tasks</span>
                <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-slate-100 border border-slate-400"></span> Job schedule / events</span>
              </div>
              <button
                v-if="selectedCalendarDay"
                type="button"
                class="mt-2 text-xs text-emerald-700 hover:underline"
                @click="selectCalendarDay(null)"
              >
                Show full month
              </button>
            </div>
          </div>

          <div
            v-if="selectedCalendarDay && selectedDaySchedule.length > 0"
            class="bg-white border border-gray-200 rounded-lg overflow-hidden"
          >
            <div class="px-4 py-3 border-b border-gray-100">
              <h3 class="text-sm font-medium text-gray-900">Site schedule on {{ selectedCalendarDay }}</h3>
              <p class="text-xs text-gray-500 mt-0.5">Read-only project calendar (not your task list)</p>
            </div>
            <ul class="divide-y divide-gray-100">
              <li v-for="item in selectedDaySchedule" :key="item.key" class="px-4 py-2.5 flex items-start gap-2">
                <span
                  class="mt-1 w-2 h-2 rounded-full shrink-0"
                  :class="item.kind === 'event' ? 'bg-amber-400' : 'bg-slate-400'"
                />
                <div class="min-w-0">
                  <div class="text-sm text-gray-800">{{ item.title }}</div>
                  <div class="text-xs text-gray-500">
                    {{ item.kind === 'event' ? 'Event' : 'Job schedule' }}
                    <span v-if="item.end && item.end !== item.start"> · {{ item.start }} → {{ item.end }}</span>
                    <span v-else-if="!item.allDay"> · {{ item.start }}</span>
                  </div>
                </div>
              </li>
            </ul>
          </div>

          <div class="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div class="px-4 py-3 border-b border-gray-100">
              <h3 class="text-sm font-medium text-gray-900">
                {{ selectedCalendarDay ? `Your tasks on ${selectedCalendarDay}` : 'Your tasks this month' }}
              </h3>
            </div>
            <p v-if="selectedDayItems.length === 0" class="p-4 text-sm text-gray-500">
              No tasks assigned to you in this period.
            </p>
            <ul v-else class="divide-y divide-gray-100">
              <li v-for="item in selectedDayItems" :key="item.key" class="px-4 py-3">
                <div class="flex items-start justify-between gap-2">
                  <div class="font-medium text-gray-900">{{ item.title }}</div>
                  <span class="shrink-0 text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                    Yours
                  </span>
                </div>
                <div class="text-sm text-gray-600 mt-1">
                  {{ item.start }}
                  <span v-if="item.end && item.end !== item.start"> → {{ item.end }}</span>
                </div>
                <div v-if="item.meta" class="text-xs text-gray-500 mt-0.5">{{ item.meta }}</div>
              </li>
            </ul>
          </div>
        </section>

        <section v-else-if="activeTab === 'requests'" class="space-y-4">
          <div class="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
            <div>
              <h2 class="text-base font-medium text-gray-900">Requests</h2>
              <p class="text-xs text-gray-500 mt-1">
                Ask the project team for something you need on site, or report an issue to resolve.
                Your request is added as a task for them to complete.
              </p>
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1" for="req-title">What do you need?</label>
              <input
                id="req-title"
                v-model="requestForm.title"
                type="text"
                maxlength="200"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                placeholder="e.g. Need access to electrical room"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1" for="req-details">Details</label>
              <textarea
                id="req-details"
                v-model="requestForm.details"
                rows="4"
                maxlength="2000"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                placeholder="Describe the issue or what you need on site"
              />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1" for="req-needed">Needed by (optional)</label>
                <input
                  id="req-needed"
                  v-model="requestForm.needed_by"
                  type="date"
                  class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>
              <label class="flex items-center gap-2 text-sm text-gray-700 mt-6 sm:mt-7">
                <input v-model="requestForm.urgent" type="checkbox" class="rounded border-gray-300" />
                Mark as urgent
              </label>
            </div>
            <button
              type="button"
              class="w-full sm:w-auto px-4 py-2.5 text-sm font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50"
              :disabled="isSubmittingRequest || !requestForm.title.trim() || !requestForm.details.trim()"
              @click="submitRequest"
            >
              {{ isSubmittingRequest ? 'Sending…' : 'Send request' }}
            </button>
          </div>

          <div class="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div class="px-4 py-3 border-b border-gray-100">
              <h3 class="text-sm font-medium text-gray-900">Your requests</h3>
            </div>
            <p v-if="(workspace.requests || []).length === 0" class="p-4 text-sm text-gray-500">
              No requests sent yet.
            </p>
            <ul v-else class="divide-y divide-gray-100">
              <li v-for="req in workspace.requests" :key="req.id" class="px-4 py-3">
                <div class="flex items-start justify-between gap-2">
                  <div class="font-medium text-gray-900">{{ req.name }}</div>
                  <span
                    class="shrink-0 text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded"
                    :class="req.urgent ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700'"
                  >
                    {{ req.urgent ? 'Urgent' : (req.status || 'planned') }}
                  </span>
                </div>
                <div v-if="req.notes_preview" class="text-sm text-gray-600 mt-1 whitespace-pre-line">{{ req.notes_preview }}</div>
                <div class="text-xs text-gray-500 mt-1">
                  <span v-if="req.needed_by">Needed by {{ req.needed_by }} · </span>
                  {{ req.created_at || '' }}
                </div>
              </li>
            </ul>
          </div>
        </section>

        <section v-else class="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div class="px-4 py-3 border-b border-gray-100">
            <h2 class="text-base font-medium text-gray-900">Project plans</h2>
            <p class="text-xs text-gray-500 mt-1">Browse folders · {{ planRows.length }} file(s)</p>
            <div class="mt-2 flex items-center gap-2 text-sm">
              <button
                v-if="plansFolderStack.length > 0"
                type="button"
                class="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50"
                @click="plansGoUp"
              >
                Up
              </button>
              <button
                v-if="plansFolderStack.length > 0"
                type="button"
                class="px-2 py-1 text-xs text-emerald-700 hover:underline"
                @click="plansGoRoot"
              >
                Root
              </button>
              <span class="text-xs text-gray-600 truncate">{{ plansBreadcrumbLabel() }}</span>
            </div>
          </div>

          <p
            v-if="planFolderRoots.length === 0 && planRows.length === 0"
            class="p-4 text-sm text-gray-500"
          >
            No plan files yet.
          </p>

          <ul v-else class="divide-y divide-gray-100">
            <li v-for="folder in visiblePlanFolders" :key="`folder-${folder.id}`">
              <button
                type="button"
                class="w-full text-left px-4 py-3 hover:bg-gray-50 flex items-center justify-between gap-2"
                @click="openPlansFolder(folder)"
              >
                <div>
                  <div class="font-medium text-gray-900">{{ folder.name }}</div>
                  <div class="text-xs text-gray-500 mt-0.5">
                    {{ (folder.children || []).length }} folder(s)
                    · {{ (folder.files || []).length }} file(s)
                  </div>
                </div>
                <span class="text-gray-400 text-lg leading-none">›</span>
              </button>
            </li>

            <li
              v-for="plan in visiblePlanFiles"
              :key="`file-${plan.id}`"
              class="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
            >
              <div>
                <div class="font-medium text-gray-900">{{ plan.original_name || `File #${plan.id}` }}</div>
                <div class="text-xs text-gray-500">
                  <span v-if="plan.file_size">{{ Math.round(plan.file_size / 1024) }} KB</span>
                </div>
              </div>
              <div class="flex gap-2">
                <button
                  type="button"
                  class="px-2 py-1 text-xs text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-50"
                  @click="openPlan(plan.id, true)"
                >
                  Open
                </button>
                <button
                  type="button"
                  class="px-2 py-1 text-xs text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                  @click="openPlan(plan.id, false)"
                >
                  Download
                </button>
              </div>
            </li>
          </ul>

          <p
            v-if="visiblePlanFolders.length === 0 && visiblePlanFiles.length === 0 && planRows.length > 0"
            class="p-4 text-sm text-gray-500"
          >
            This folder is empty.
          </p>
        </section>
      </template>
    </main>
  </div>
</template>
