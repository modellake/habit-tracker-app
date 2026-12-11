import { app, subscribe } from '/_wrapflow/client.mjs'

const $ = (id) => document.getElementById(id)
const APP_TIME_ZONE = 'Europe/Stockholm'

function isoDayInZone(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type) => parts.find((p) => p.type === type)?.value || '01'
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDaysIso(isoDay, delta) {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

function formatReadableDay(isoDay) {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString([], {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

function shortDayLetter(isoDay) {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString([], {
    weekday: 'narrow',
    timeZone: 'UTC',
  })
}

const TODAY = isoDayInZone()

function makeSampleHabits() {
  return [
    { id: '__sample_1__', isSample: true, name: 'Read 20 pages', cue: 'Before bed', target_per_week: 5, color: 'emerald', archived: false },
    { id: '__sample_2__', isSample: true, name: 'Morning walk', cue: 'Right after coffee', target_per_week: 6, color: 'cobalt', archived: false },
    { id: '__sample_3__', isSample: true, name: 'Stretch 10 min', cue: 'After work', target_per_week: 4, color: 'amber', archived: false },
  ]
}

function makeSampleCheckins() {
  return [
    { id: '__sc_1__', habit: '__sample_1__', day: addDaysIso(TODAY, -1), note: '' },
    { id: '__sc_2__', habit: '__sample_1__', day: addDaysIso(TODAY, -2), note: '' },
    { id: '__sc_3__', habit: '__sample_1__', day: addDaysIso(TODAY, -3), note: '' },
    { id: '__sc_4__', habit: '__sample_2__', day: TODAY, note: '' },
    { id: '__sc_5__', habit: '__sample_2__', day: addDaysIso(TODAY, -1), note: '' },
    { id: '__sc_6__', habit: '__sample_3__', day: addDaysIso(TODAY, -2), note: '' },
  ]
}

let unsubHabits = null
let unsubCheckins = null

const state = {
  user: app.auth?.currentUser?.() || app.user || null,
  tab: 'active',
  habits: [],
  checkins: [],
  sampleHabits: makeSampleHabits(),
  sampleCheckins: makeSampleCheckins(),
  editingId: null,
  deletingId: null,
  pendingAction: null,
  busyIds: new Set(),
  authStep: 'email',
  pendingEmail: '',
}

function recordIdOf(row) {
  return row?._wf_record_id || row?.id || null
}

function setBanner(text, { error = false } = {}) {
  const el = $('statusBanner')
  if (!el) return
  if (!text) {
    el.hidden = true
    el.textContent = ''
    el.classList.remove('is-error')
    return
  }
  el.hidden = false
  el.classList.toggle('is-error', error)
  el.textContent = text
}

function isDarkActive() {
  const explicit = document.documentElement.dataset.theme
  if (explicit === 'dark') return true
  if (explicit === 'light') return false
  return matchMedia('(prefers-color-scheme: dark)').matches
}

function syncThemeLabel() {
  $('themeToggle').textContent = isDarkActive() ? 'Light' : 'Dark'
}

function applyTheme(theme, { persist = true } = {}) {
  document.documentElement.dataset.theme = theme
  syncThemeLabel()
  if (persist) {
    try { localStorage.setItem('cadence-theme', theme) } catch {}
  }
}

function usingSamples() {
  return !state.user
}

function activeDataset() {
  return usingSamples()
    ? { habits: state.sampleHabits, checkins: state.sampleCheckins }
    : { habits: state.habits, checkins: state.checkins }
}

function lastNDays(n) {
  const days = []
  for (let i = n - 1; i >= 0; i -= 1) days.push(addDaysIso(TODAY, -i))
  return days
}

function computeStreak(habitId, checkins) {
  const daySet = new Set(checkins.filter((c) => c.habit === habitId).map((c) => c.day))
  let cursor = daySet.has(TODAY) ? TODAY : addDaysIso(TODAY, -1)
  let streak = 0
  while (daySet.has(cursor)) {
    streak += 1
    cursor = addDaysIso(cursor, -1)
  }
  return streak
}

function findCheckin(habitId, day, checkins) {
  return checkins.find((c) => c.habit === habitId && c.day === day) || null
}

async function toggleCheckin(habit, day) {
  const habitId = recordIdOf(habit)
  const key = `${habitId}:${day}`
  if (state.busyIds.has(key)) return

  if (usingSamples()) {
    const existing = findCheckin(habitId, day, state.sampleCheckins)
    if (existing) {
      state.sampleCheckins = state.sampleCheckins.filter((c) => recordIdOf(c) !== recordIdOf(existing))
    } else {
      state.sampleCheckins = [...state.sampleCheckins, { id: crypto.randomUUID(), habit: habitId, day, note: '' }]
    }
    renderAll()
    return
  }

  state.busyIds.add(key)
  try {
    const existing = findCheckin(habitId, day, state.checkins)
    if (existing) {
      const cid = recordIdOf(existing)
      await app.command('undo-checkin').execute({}, { recordId: cid, idempotencyKey: crypto.randomUUID() })
      state.checkins = state.checkins.filter((c) => recordIdOf(c) !== cid)
    } else {
      const res = await app.command('log-checkin').execute({
        habit: habitId,
        day,
        note: '',
      }, { idempotencyKey: crypto.randomUUID() })
      const saved = res?.record || res?.outputs || res
      if (saved && recordIdOf(saved)) {
        state.checkins = [saved, ...state.checkins.filter((c) => recordIdOf(c) !== recordIdOf(saved))]
      }
    }
    setBanner('')
    renderAll()
  } catch (error) {
    setBanner(error?.message || 'Could not update check-in.', { error: true })
  } finally {
    state.busyIds.delete(key)
  }
}

function renderAll() {
  const { habits, checkins } = activeDataset()
  const activeHabits = habits.filter((h) => !h.archived)
  const visible = habits.filter((h) => (state.tab === 'archived' ? Boolean(h.archived) : !h.archived))
  const weekDays = lastNDays(7)

  $('todayLabel').textContent = formatReadableDay(TODAY)
  $('samplePill').hidden = !usingSamples()

  const doneToday = activeHabits.filter((h) => Boolean(findCheckin(recordIdOf(h), TODAY, checkins))).length
  $('todayDoneNum').textContent = `${doneToday}/${activeHabits.length}`

  const weekSet = new Set(weekDays)
  const activeIds = new Set(activeHabits.map((h) => recordIdOf(h)))
  const weekCount = checkins.filter((c) => activeIds.has(c.habit) && weekSet.has(c.day)).length
  $('weekDoneNum').textContent = String(weekCount)

  const bestStreak = activeHabits.reduce((max, h) => Math.max(max, computeStreak(recordIdOf(h), checkins)), 0)
  $('bestStreakNum').textContent = `${bestStreak}d`

  // Week header
  const wh = $('weekHeader')
  const whFrag = document.createDocumentFragment()
  for (const d of weekDays) {
    const s = document.createElement('span')
    s.className = 'week-day-lbl'
    s.textContent = shortDayLetter(d)
    whFrag.appendChild(s)
  }
  wh.replaceChildren(whFrag)

  // Habit rows
  const list = $('habitList')
  const empty = $('emptyState')
  if (visible.length === 0) {
    list.replaceChildren()
    empty.hidden = false
    $('emptyStateText').textContent = state.tab === 'archived'
      ? 'No archived habits.'
      : 'No active habits yet.'
    $('emptyAddBtn').hidden = state.tab === 'archived'
  } else {
    empty.hidden = true
    const frag = document.createDocumentFragment()
    for (const h of visible) {
      const hid = recordIdOf(h)
      const doneNow = Boolean(findCheckin(hid, TODAY, checkins))
      const streak = computeStreak(hid, checkins)
      const weekHits = weekDays.filter((d) => Boolean(findCheckin(hid, d, checkins))).length

      const li = document.createElement('li')
      li.className = 'habit-row'

      const checkBtn = document.createElement('button')
      checkBtn.type = 'button'
      checkBtn.className = `check-btn${doneNow ? ' is-done' : ''}`
      checkBtn.setAttribute('aria-pressed', String(doneNow))
      checkBtn.setAttribute('aria-label', `${doneNow ? 'Uncheck' : 'Check in'} ${h.name} for today`)
      const svgNs = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(svgNs, 'svg')
      svg.setAttribute('viewBox', '0 0 20 20')
      svg.setAttribute('width', '16')
      svg.setAttribute('height', '16')
      svg.setAttribute('fill', 'none')
      svg.setAttribute('stroke', 'currentColor')
      svg.setAttribute('stroke-width', '2.5')
      svg.setAttribute('stroke-linecap', 'round')
      svg.setAttribute('stroke-linejoin', 'round')
      svg.setAttribute('aria-hidden', 'true')
      const path = document.createElementNS(svgNs, 'path')
      path.setAttribute('d', 'M4.5 10.5l3.5 3.5 7.5-8')
      svg.appendChild(path)
      checkBtn.appendChild(svg)
      checkBtn.onclick = () => void toggleCheckin(h, TODAY)

      const info = document.createElement('div')
      info.className = 'habit-info'
      const nameRow = document.createElement('div')
      nameRow.className = 'habit-name-row'
      const dot = document.createElement('span')
      dot.className = `habit-dot dot-${h.color || 'emerald'}`
      const nameEl = document.createElement('span')
      nameEl.className = 'habit-name'
      nameEl.textContent = h.name
      nameRow.append(dot, nameEl)

      const sub = document.createElement('div')
      sub.className = 'habit-sub'
      if (streak > 0) {
        const badge = document.createElement('span')
        badge.className = 'streak-chip'
        badge.textContent = `${streak}d streak`
        sub.appendChild(badge)
      }
      const weekStat = document.createElement('span')
      weekStat.textContent = `${weekHits}/${h.target_per_week || 5} this week`
      sub.appendChild(weekStat)
      if (h.cue) {
        const cueEl = document.createElement('span')
        cueEl.textContent = `· ${h.cue}`
        sub.appendChild(cueEl)
      }
      info.append(nameRow, sub)

      const strip = document.createElement('div')
      strip.className = 'week-strip'
      for (const d of weekDays) {
        const isDone = Boolean(findCheckin(hid, d, checkins))
        const dayBtn = document.createElement('button')
        dayBtn.type = 'button'
        dayBtn.className = `day-dot${isDone ? ' is-done' : ''}`
        dayBtn.setAttribute('aria-pressed', String(isDone))
        dayBtn.setAttribute('aria-label', `${h.name} on ${formatReadableDay(d)}`)
        dayBtn.textContent = shortDayLetter(d)
        dayBtn.onclick = () => void toggleCheckin(h, d)
        strip.appendChild(dayBtn)
      }

      const actions = document.createElement('div')
      actions.className = 'row-actions'
      const editBtn = document.createElement('button')
      editBtn.type = 'button'
      editBtn.className = 'btn btn-ghost btn-sm'
      editBtn.textContent = 'Edit'
      editBtn.onclick = () => openHabitDialog(h)

      const delBtn = document.createElement('button')
      delBtn.type = 'button'
      delBtn.className = 'btn btn-ghost btn-sm btn-danger-text'
      delBtn.textContent = 'Delete'
      delBtn.onclick = () => openDeleteDialog(h)
      actions.append(editBtn, delBtn)

      li.append(checkBtn, info, strip, actions)
      frag.appendChild(li)
    }
    list.replaceChildren(frag)
  }

  // 8-week (56-day) heatmap
  const days56 = lastNDays(56)
  const countsByDay = new Map()
  let total56 = 0
  for (const c of checkins) {
    if (!activeIds.has(c.habit)) continue
    countsByDay.set(c.day, (countsByDay.get(c.day) || 0) + 1)
  }
  const grid = $('heatmapGrid')
  const hFrag = document.createDocumentFragment()
  const denom = Math.max(1, activeHabits.length)
  for (const d of days56) {
    const count = countsByDay.get(d) || 0
    total56 += count
    const ratio = count / denom
    const lvl = count === 0 ? '' : (ratio >= 0.85 ? ' lvl-3' : (ratio >= 0.45 ? ' lvl-2' : ' lvl-1'))
    const cell = document.createElement('div')
    cell.className = `heat-cell${lvl}`
    cell.title = `${formatReadableDay(d)}: ${count} check-in${count === 1 ? '' : 's'}`
    hFrag.appendChild(cell)
  }
  grid.replaceChildren(hFrag)
  $('heatmapSummary').textContent = `${total56} check-in${total56 === 1 ? '' : 's'}`
}

function updateAuthUi() {
  const signedIn = Boolean(state.user)
  $('signInBtn').hidden = signedIn
  $('signOutBtn').hidden = !signedIn
  $('connectAiLink').hidden = !signedIn
  $('memberEmailTag').hidden = !signedIn
  $('memberEmailTag').textContent = state.user?.email || ''
}

function syncSubscriptions() {
  if (unsubHabits) { unsubHabits(); unsubHabits = null }
  if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }

  unsubHabits = subscribe('my-habits', { limit: 100 }, ({ items }) => {
    const liveUser = app.auth?.currentUser?.() || app.user || null
    if (liveUser && !state.user) {
      state.user = liveUser
      updateAuthUi()
    }
    state.habits = items || []
    renderAll()
  }, {
    onError: (err) => {
      if (err?.status === 401 || err?.code === 'unauthorized') {
        if (!state.user) { state.habits = []; renderAll() }
        return
      }
      setBanner(err?.message || 'Could not load habits.', { error: true })
    },
  })

  unsubCheckins = subscribe('my-checkins', { limit: 500 }, ({ items }) => {
    state.checkins = items || []
    renderAll()
  }, {
    onError: (err) => {
      if (err?.status === 401 || err?.code === 'unauthorized') {
        if (!state.user) { state.checkins = []; renderAll() }
        return
      }
      setBanner(err?.message || 'Could not load check-ins.', { error: true })
    },
  })
}

syncSubscriptions()

function resetAuthDialogToEmail() {
  state.authStep = 'email'
  state.pendingEmail = ''
  $('authEmail').readOnly = false
  $('authCodeWrap').hidden = true
  $('authCode').required = false
  $('authCode').value = ''
  $('authChangeEmailBtn').hidden = true
  $('authStatus').hidden = true
  $('authStatus').textContent = ''
  $('authError').hidden = true
  $('authSubmitBtn').textContent = 'Send sign-in code'
}

function openAuthDialog(pendingAction = null) {
  state.pendingAction = pendingAction
  resetAuthDialogToEmail()
  $('authDialog').showModal()
  $('authEmail').focus()
}

function openHabitDialog(habit = null) {
  if (!state.user) {
    openAuthDialog({ type: 'habitDialog', habit })
    return
  }
  state.editingId = habit && !habit.isSample ? recordIdOf(habit) : null
  $('habitDialogTitle').textContent = state.editingId ? 'Edit habit' : 'Add habit'
  $('habitSubmitBtn').textContent = state.editingId ? 'Save changes' : 'Save habit'
  $('hName').value = habit ? (habit.name || '') : ''
  $('hCue').value = habit ? (habit.cue || '') : ''
  $('hTarget').value = habit ? String(habit.target_per_week || 5) : '5'
  $('hColor').value = habit ? (habit.color || 'emerald') : 'emerald'
  $('hArchived').checked = Boolean(habit && habit.archived)
  $('hArchivedWrap').hidden = !state.editingId
  $('habitFormError').hidden = true
  $('habitDialog').showModal()
  $('hName').focus()
}

function openDeleteDialog(habit) {
  if (usingSamples()) {
    const id = recordIdOf(habit)
    state.sampleHabits = state.sampleHabits.filter((h) => recordIdOf(h) !== id)
    state.sampleCheckins = state.sampleCheckins.filter((c) => c.habit !== id)
    renderAll()
    return
  }
  state.deletingId = recordIdOf(habit)
  $('deleteError').hidden = true
  $('deleteDialogCopy').textContent = `Permanently delete "${habit.name}" and its check-in history?`
  $('deleteDialog').showModal()
}

function wireEvents() {
  const savedTheme = (() => { try { return localStorage.getItem('cadence-theme') } catch { return null } })()
  if (savedTheme === 'light' || savedTheme === 'dark') applyTheme(savedTheme, { persist: false })
  else syncThemeLabel()
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', syncThemeLabel)
  $('themeToggle').onclick = () => applyTheme(isDarkActive() ? 'light' : 'dark')

  updateAuthUi()
  renderAll()

  $('addHabitBtn').onclick = () => openHabitDialog(null)
  $('emptyAddBtn').onclick = () => openHabitDialog(null)

  $('tabActive').onclick = () => {
    state.tab = 'active'
    $('tabActive').classList.add('is-active'); $('tabActive').setAttribute('aria-selected', 'true')
    $('tabArchived').classList.remove('is-active'); $('tabArchived').setAttribute('aria-selected', 'false')
    renderAll()
  }
  $('tabArchived').onclick = () => {
    state.tab = 'archived'
    $('tabArchived').classList.add('is-active'); $('tabArchived').setAttribute('aria-selected', 'true')
    $('tabActive').classList.remove('is-active'); $('tabActive').setAttribute('aria-selected', 'false')
    renderAll()
  }

  $('habitDialogClose').onclick = () => $('habitDialog').close()
  $('habitCancelBtn').onclick = () => $('habitDialog').close()
  $('habitForm').onsubmit = async (e) => {
    e.preventDefault()
    const errEl = $('habitFormError')
    errEl.hidden = true
    const payload = {
      name: $('hName').value.trim(),
      cue: $('hCue').value.trim(),
      target_per_week: Math.max(1, Math.min(7, Number($('hTarget').value) || 5)),
      color: $('hColor').value,
    }
    if (!payload.name) {
      errEl.textContent = 'Habit name is required.'
      errEl.hidden = false
      return
    }
    $('habitSubmitBtn').disabled = true
    try {
      const wasEdit = Boolean(state.editingId)
      const res = wasEdit
        ? await app.command('update-habit').execute(
            { ...payload, archived: $('hArchived').checked },
            { recordId: state.editingId, idempotencyKey: crypto.randomUUID() },
          )
        : await app.command('create-habit').execute(payload, { idempotencyKey: crypto.randomUUID() })
      const saved = res?.record || res?.outputs || res
      const sid = recordIdOf(saved) || state.editingId
      $('habitDialog').close()
      if (sid) {
        const merged = { ...payload, archived: wasEdit ? $('hArchived').checked : false, ...(saved || {}), id: sid, _wf_record_id: sid }
        state.habits = wasEdit
          ? state.habits.map((h) => (recordIdOf(h) === sid ? merged : h))
          : [...state.habits, merged]
      }
      setBanner(wasEdit ? 'Habit updated.' : 'Habit added.')
      renderAll()
    } catch (error) {
      errEl.textContent = error?.message || 'Could not save habit.'
      errEl.hidden = false
    } finally {
      $('habitSubmitBtn').disabled = false
    }
  }

  $('deleteCancelBtn').onclick = () => $('deleteDialog').close()
  $('deleteConfirmBtn').onclick = async () => {
    const hid = state.deletingId
    if (!hid || !state.user) return
    $('deleteConfirmBtn').disabled = true
    $('deleteError').hidden = true
    try {
      const related = state.checkins.filter((c) => c.habit === hid)
      for (const c of related) {
        await app.command('undo-checkin').execute({}, { recordId: recordIdOf(c), idempotencyKey: crypto.randomUUID() })
      }
      await app.command('delete-habit').execute({}, { recordId: hid, idempotencyKey: crypto.randomUUID() })
      state.checkins = state.checkins.filter((c) => c.habit !== hid)
      state.habits = state.habits.filter((h) => recordIdOf(h) !== hid)
      $('deleteDialog').close()
      setBanner('Habit deleted.')
      renderAll()
    } catch (error) {
      $('deleteError').textContent = error?.message || 'Could not delete habit.'
      $('deleteError').hidden = false
    } finally {
      $('deleteConfirmBtn').disabled = false
    }
  }

  const authDialog = $('authDialog')
  $('signInBtn').onclick = () => openAuthDialog(null)
  $('authCloseBtn').onclick = () => authDialog.close()
  $('authChangeEmailBtn').onclick = () => { resetAuthDialogToEmail(); $('authEmail').focus() }
  $('signOutBtn').onclick = async () => {
    try { await app.auth?.signOut() } catch {}
    if (unsubHabits) { unsubHabits(); unsubHabits = null }
    if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }
    state.user = null
    state.habits = []
    state.checkins = []
    state.sampleHabits = makeSampleHabits()
    state.sampleCheckins = makeSampleCheckins()
    updateAuthUi()
    renderAll()
    setBanner('Signed out.')
  }
  $('authForm').onsubmit = async (e) => {
    e.preventDefault()
    const errEl = $('authError')
    const statusEl = $('authStatus')
    const submitBtn = $('authSubmitBtn')
    errEl.hidden = true
    submitBtn.disabled = true
    try {
      if (state.authStep === 'email') {
        const email = $('authEmail').value.trim()
        await app.auth.requestCode({ email })
        state.pendingEmail = email
        state.authStep = 'code'
        $('authEmail').readOnly = true
        $('authCodeWrap').hidden = false
        $('authCode').required = true
        $('authChangeEmailBtn').hidden = false
        statusEl.textContent = 'If this address has access, a 6-digit code is on its way.'
        statusEl.hidden = false
        submitBtn.textContent = 'Verify & sign in'
        $('authCode').focus()
      } else {
        const code = $('authCode').value.trim()
        const verified = await app.auth.verifyCode({ email: state.pendingEmail, code })
        state.user = app.auth?.currentUser?.() || app.user || verified?.user || { email: state.pendingEmail }
        authDialog.close()
        updateAuthUi()
        syncSubscriptions()
        const pending = state.pendingAction
        state.pendingAction = null
        if (pending?.type === 'habitDialog') openHabitDialog(pending.habit)
      }
    } catch (error) {
      errEl.textContent = error?.message || 'Sign-in failed. Try again.'
      errEl.hidden = false
    } finally {
      submitBtn.disabled = false
    }
  }

  window.addEventListener('pagehide', () => {
    if (unsubHabits) { unsubHabits(); unsubHabits = null }
    if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) syncSubscriptions()
  })
}

wireEvents()
