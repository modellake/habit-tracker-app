import { app, subscribe } from '/_wrapflow/client.mjs'

const $ = (id) => document.getElementById(id)

function todayIso() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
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

function makeSampleHabits() {
  return [
    { id: '__sample_1__', isSample: true, name: 'Read 20 pages', cue: 'Before bed', target_per_week: 5, color: 'emerald', archived: false },
    { id: '__sample_2__', isSample: true, name: 'Morning walk', cue: 'Right after coffee', target_per_week: 6, color: 'cobalt', archived: false },
    { id: '__sample_3__', isSample: true, name: 'Stretch 10 min', cue: 'After work', target_per_week: 4, color: 'amber', archived: false },
  ]
}

function makeSampleCheckins(today) {
  return [
    { id: '__sc_1__', habit: '__sample_1__', day: addDaysIso(today, -1), note: '' },
    { id: '__sc_2__', habit: '__sample_1__', day: addDaysIso(today, -2), note: '' },
    { id: '__sc_3__', habit: '__sample_1__', day: addDaysIso(today, -3), note: '' },
    { id: '__sc_4__', habit: '__sample_2__', day: today, note: '' },
    { id: '__sc_5__', habit: '__sample_2__', day: addDaysIso(today, -1), note: '' },
    { id: '__sc_6__', habit: '__sample_3__', day: addDaysIso(today, -2), note: '' },
  ]
}

let unsubHabits = null
let unsubCheckins = null

const initialToday = todayIso()

const state = {
  today: initialToday,
  authEpoch: 0,
  user: app.auth?.currentUser?.() || app.user || null,
  tab: 'active',
  habits: [],
  checkins: [],
  sampleHabits: makeSampleHabits(),
  sampleCheckins: makeSampleCheckins(initialToday),
  editingId: null,
  deletingHabit: null,
  pendingAction: null,
  busyKeys: new Set(),
  authStep: 'email',
  pendingEmail: '',
}

function recordIdOf(row) {
  return row?._wf_record_id || row?.id || null
}

function versionOf(row) {
  return typeof row?._wf_version === 'number' ? row._wf_version : undefined
}

function extractSavedRow(res) {
  if (!res || typeof res !== 'object') return null
  return res.item || res.record || res.outputs || null
}

function setBanner(text, { error = false } = {}) {
  const wrap = $('bannerWrap')
  const el = $('statusBanner')
  if (!wrap || !el) return
  if (!text) {
    wrap.hidden = true
    el.textContent = ''
    el.classList.remove('is-error')
    return
  }
  wrap.hidden = false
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
  for (let i = n - 1; i >= 0; i -= 1) days.push(addDaysIso(state.today, -i))
  return days
}

function computeStreak(habitId, checkins) {
  const daySet = new Set(checkins.filter((c) => c.habit === habitId).map((c) => c.day))
  let cursor = daySet.has(state.today) ? state.today : addDaysIso(state.today, -1)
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

function setTab(nextTab) {
  state.tab = nextTab
  const isActive = nextTab === 'active'
  $('tabActive').classList.toggle('is-active', isActive)
  $('tabActive').setAttribute('aria-selected', String(isActive))
  $('tabArchived').classList.toggle('is-active', !isActive)
  $('tabArchived').setAttribute('aria-selected', String(!isActive))
  $('habitPanel').setAttribute('aria-labelledby', isActive ? 'tabActive' : 'tabArchived')
  renderAll()
}

async function toggleCheckin(habit, day) {
  if (habit.archived) return
  const habitId = recordIdOf(habit)
  const key = `${habitId}:${day}`
  if (state.busyKeys.has(key)) return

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

  const epoch = state.authEpoch
  state.busyKeys.add(key)
  renderAll()
  try {
    const existing = findCheckin(habitId, day, state.checkins)
    if (existing) {
      const cid = recordIdOf(existing)
      const opts = { recordId: cid, idempotencyKey: crypto.randomUUID() }
      const ver = versionOf(existing)
      if (ver !== undefined) opts.expectedVersion = ver
      await app.command('undo-checkin').execute({}, opts)
      if (epoch !== state.authEpoch) return
      state.checkins = state.checkins.filter((c) => recordIdOf(c) !== cid)
    } else {
      const res = await app.command('log-checkin').execute({
        habit: habitId,
        day,
        note: '',
      }, { idempotencyKey: crypto.randomUUID() })
      if (epoch !== state.authEpoch) return
      const saved = extractSavedRow(res)
      const sid = recordIdOf(saved) || res?.recordId
      if (sid) {
        const merged = { habit: habitId, day, note: '', ...(saved || {}), id: sid, _wf_record_id: sid }
        state.checkins = [merged, ...state.checkins.filter((c) => recordIdOf(c) !== sid)]
      }
    }
    setBanner('')
  } catch (error) {
    if (epoch === state.authEpoch) {
      setBanner(error?.message || 'Could not update check-in.', { error: true })
    }
  } finally {
    state.busyKeys.delete(key)
    renderAll()
  }
}

async function restoreHabit(habit) {
  const hid = recordIdOf(habit)
  if (!hid || !state.user) return
  const epoch = state.authEpoch
  const key = `restore:${hid}`
  if (state.busyKeys.has(key)) return
  state.busyKeys.add(key)
  renderAll()
  try {
    const payload = {
      name: habit.name,
      cue: habit.cue || '',
      target_per_week: Math.max(1, Math.min(7, Math.round(Number(habit.target_per_week) || 5))),
      color: habit.color || 'emerald',
      archived: false,
    }
    const opts = { recordId: hid, idempotencyKey: crypto.randomUUID() }
    const ver = versionOf(habit)
    if (ver !== undefined) opts.expectedVersion = ver
    const res = await app.command('update-habit').execute(payload, opts)
    if (epoch !== state.authEpoch) return
    const saved = extractSavedRow(res)
    const merged = { ...habit, ...payload, ...(saved || {}), id: hid, _wf_record_id: hid, archived: false }
    state.habits = state.habits.map((h) => (recordIdOf(h) === hid ? merged : h))
    setBanner(`Restored "${habit.name}".`)
    setTab('active')
  } catch (error) {
    if (epoch === state.authEpoch) setBanner(error?.message || 'Could not restore habit.', { error: true })
  } finally {
    state.busyKeys.delete(key)
    renderAll()
  }
}

function renderAll() {
  const { habits, checkins } = activeDataset()
  const activeHabits = habits.filter((h) => !h.archived)
  const visible = habits.filter((h) => (state.tab === 'archived' ? Boolean(h.archived) : !h.archived))
  const weekDays = lastNDays(7)

  $('todayLabel').textContent = formatReadableDay(state.today)
  $('samplePill').hidden = !usingSamples()

  const doneToday = activeHabits.filter((h) => Boolean(findCheckin(recordIdOf(h), state.today, checkins))).length
  $('todayDoneNum').textContent = `${doneToday}/${activeHabits.length}`

  const weekSet = new Set(weekDays)
  const activeIds = new Set(activeHabits.map((h) => recordIdOf(h)))
  const weekCount = checkins.filter((c) => activeIds.has(c.habit) && weekSet.has(c.day)).length
  $('weekDoneNum').textContent = String(weekCount)

  const bestStreak = activeHabits.reduce((max, h) => Math.max(max, computeStreak(recordIdOf(h), checkins)), 0)
  $('bestStreakNum').textContent = `${bestStreak}d`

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
      const isArchived = Boolean(h.archived)
      const doneNow = Boolean(findCheckin(hid, state.today, checkins))
      const todayBusy = state.busyKeys.has(`${hid}:${state.today}`)
      const streak = computeStreak(hid, checkins)
      const weekHits = weekDays.filter((d) => Boolean(findCheckin(hid, d, checkins))).length

      const li = document.createElement('li')
      li.className = 'habit-row'

      const checkBtn = document.createElement('button')
      checkBtn.type = 'button'
      checkBtn.className = `check-btn${doneNow ? ' is-done' : ''}`
      checkBtn.disabled = isArchived || todayBusy
      if (todayBusy) checkBtn.setAttribute('aria-busy', 'true')
      checkBtn.setAttribute('aria-pressed', String(doneNow))
      checkBtn.setAttribute('aria-label', isArchived ? `${h.name} (archived)` : `${doneNow ? 'Uncheck' : 'Check in'} ${h.name} for today`)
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
      checkBtn.onclick = () => void toggleCheckin(h, state.today)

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
        cueEl.className = 'habit-cue'
        cueEl.textContent = h.cue
        sub.appendChild(cueEl)
      }
      info.append(nameRow, sub)

      const strip = document.createElement('div')
      strip.className = 'week-strip'
      for (const d of weekDays) {
        const isDone = Boolean(findCheckin(hid, d, checkins))
        const isToday = d === state.today
        const dayBusy = state.busyKeys.has(`${hid}:${d}`)
        const dayBtn = document.createElement('button')
        dayBtn.type = 'button'
        dayBtn.className = `day-dot${isDone ? ' is-done' : ''}${isToday ? ' is-today' : ''}`
        dayBtn.disabled = isArchived || dayBusy
        if (dayBusy) dayBtn.setAttribute('aria-busy', 'true')
        dayBtn.setAttribute('aria-pressed', String(isDone))
        dayBtn.setAttribute('aria-label', `${h.name} on ${formatReadableDay(d)}${isToday ? ' (today)' : ''}`)
        dayBtn.textContent = shortDayLetter(d)
        dayBtn.onclick = () => void toggleCheckin(h, d)
        strip.appendChild(dayBtn)
      }

      const actions = document.createElement('div')
      actions.className = 'row-actions'
      if (usingSamples()) {
        const saveBtn = document.createElement('button')
        saveBtn.type = 'button'
        saveBtn.className = 'btn btn-ghost btn-sm'
        saveBtn.textContent = 'Save'
        saveBtn.onclick = () => openHabitDialog(h)
        actions.appendChild(saveBtn)
      } else {
        if (isArchived) {
          const restoreBtn = document.createElement('button')
          restoreBtn.type = 'button'
          restoreBtn.className = 'btn btn-ghost btn-sm'
          restoreBtn.textContent = 'Restore'
          restoreBtn.disabled = state.busyKeys.has(`restore:${hid}`)
          restoreBtn.onclick = () => void restoreHabit(h)
          actions.appendChild(restoreBtn)
        } else {
          const editBtn = document.createElement('button')
          editBtn.type = 'button'
          editBtn.className = 'btn btn-ghost btn-sm'
          editBtn.textContent = 'Edit'
          editBtn.onclick = () => openHabitDialog(h)
          actions.appendChild(editBtn)
        }
        const delBtn = document.createElement('button')
        delBtn.type = 'button'
        delBtn.className = 'btn btn-ghost btn-sm btn-danger-text'
        delBtn.textContent = 'Delete'
        delBtn.onclick = () => openDeleteDialog(h)
        actions.appendChild(delBtn)
      }

      li.append(checkBtn, info, strip, actions)
      frag.appendChild(li)
    }
    list.replaceChildren(frag)
  }

  const days56 = lastNDays(56)
  const countsByDay = new Map()
  for (const c of checkins) {
    if (!activeIds.has(c.habit)) continue
    countsByDay.set(c.day, (countsByDay.get(c.day) || 0) + 1)
  }
  const grid = $('heatmapGrid')
  const hFrag = document.createDocumentFragment()
  let total56 = 0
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
  const summaryText = `${total56} check-in${total56 === 1 ? '' : 's'}`
  $('heatmapSummary').textContent = summaryText
  grid.setAttribute('aria-label', `Last 8 weeks: ${summaryText} across 56 days`)
}

function updateAuthUi() {
  const signedIn = Boolean(state.user)
  $('signInBtn').hidden = signedIn
  $('signOutBtn').hidden = !signedIn
  $('connectAiLink').hidden = !signedIn
  $('memberEmailTag').hidden = !signedIn
  $('memberEmailTag').textContent = state.user?.email || ''
}

function handleSessionExpired() {
  if (!state.user) return
  state.authEpoch += 1
  state.user = null
  state.habits = []
  state.checkins = []
  if (unsubHabits) { unsubHabits(); unsubHabits = null }
  if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }
  try { void app.auth?.signOut?.() } catch {}
  updateAuthUi()
  renderAll()
  setBanner('Your session expired. Sign in again to access your habits.', { error: true })
}

function hydrateLiveUser() {
  const liveUser = app.auth?.currentUser?.() || app.user || null
  if (liveUser && !state.user) {
    state.user = liveUser
    updateAuthUi()
  }
}

function syncSubscriptions() {
  if (unsubHabits) { unsubHabits(); unsubHabits = null }
  if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }
  const epoch = state.authEpoch

  unsubHabits = subscribe('my-habits', { limit: 100 }, ({ items }) => {
    if (epoch !== state.authEpoch) return
    hydrateLiveUser()
    state.habits = items || []
    renderAll()
  }, {
    onError: (err) => {
      if (epoch !== state.authEpoch) return
      if (err?.status === 401 || err?.code === 'unauthorized') {
        if (state.user) handleSessionExpired()
        else { state.habits = []; renderAll() }
        return
      }
      setBanner(err?.message || 'Could not load habits.', { error: true })
    },
  })

  unsubCheckins = subscribe('my-checkins', { limit: 200 }, ({ items }) => {
    if (epoch !== state.authEpoch) return
    hydrateLiveUser()
    state.checkins = items || []
    renderAll()
  }, {
    onError: (err) => {
      if (epoch !== state.authEpoch) return
      if (err?.status === 401 || err?.code === 'unauthorized') {
        if (state.user) handleSessionExpired()
        else { state.checkins = []; renderAll() }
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
  $('authEmail').removeAttribute('aria-invalid')
  $('authCode').removeAttribute('aria-invalid')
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
  $('hName').removeAttribute('aria-invalid')
  $('habitFormError').hidden = true
  $('habitDialog').showModal()
  $('hName').focus()
}

function openDeleteDialog(habit) {
  state.deletingHabit = habit
  $('deleteError').hidden = true
  $('deleteDialogCopy').textContent = `Permanently delete "${habit.name}" and its check-in history?`
  $('deleteDialog').showModal()
  $('deleteCancelBtn').focus()
}

async function fetchAllCheckinsForHabit(habitId) {
  const byId = new Map()
  for (const c of state.checkins) {
    if (c.habit === habitId && recordIdOf(c)) byId.set(recordIdOf(c), c)
  }
  if (typeof app.view === 'function') {
    const seenCursors = new Set()
    let cursor = null
    for (let page = 0; page < 50; page += 1) {
      const params = cursor ? { limit: 200, cursor } : { limit: 200 }
      const res = await app.view('my-checkins').query(params)
      const items = res?.items || []
      for (const c of items) {
        if (c.habit === habitId && recordIdOf(c)) byId.set(recordIdOf(c), c)
      }
      const nextCursor = res?.page?.nextCursor ?? res?.nextCursor ?? res?.cursor ?? null
      if (!nextCursor || res?.page?.hasMore === false || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
  }
  return [...byId.values()]
}

function refreshDayIfRolledOver() {
  const nowDay = todayIso()
  if (nowDay !== state.today) {
    state.today = nowDay
    if (usingSamples()) state.sampleCheckins = makeSampleCheckins(nowDay)
    renderAll()
  }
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

  const tabActive = $('tabActive')
  const tabArchived = $('tabArchived')
  tabActive.onclick = () => setTab('active')
  tabArchived.onclick = () => setTab('archived')
  for (const tabEl of [tabActive, tabArchived]) {
    tabEl.onkeydown = (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const next = tabEl === tabActive ? tabArchived : tabActive
        next.focus()
        setTab(next === tabActive ? 'active' : 'archived')
      }
    }
  }

  $('habitDialogClose').onclick = () => $('habitDialog').close()
  $('habitCancelBtn').onclick = () => $('habitDialog').close()
  $('habitForm').onsubmit = async (e) => {
    e.preventDefault()
    const errEl = $('habitFormError')
    errEl.hidden = true
    $('hName').removeAttribute('aria-invalid')
    const payload = {
      name: $('hName').value.trim(),
      cue: $('hCue').value.trim(),
      target_per_week: Math.max(1, Math.min(7, Math.round(Number($('hTarget').value) || 5))),
      color: $('hColor').value,
    }
    if (!payload.name) {
      errEl.textContent = 'Habit name is required.'
      errEl.hidden = false
      $('hName').setAttribute('aria-invalid', 'true')
      $('hName').focus()
      return
    }
    const epoch = state.authEpoch
    $('habitSubmitBtn').disabled = true
    try {
      const wasEdit = Boolean(state.editingId)
      let res
      if (wasEdit) {
        const existing = state.habits.find((h) => recordIdOf(h) === state.editingId)
        const opts = { recordId: state.editingId, idempotencyKey: crypto.randomUUID() }
        const ver = versionOf(existing)
        if (ver !== undefined) opts.expectedVersion = ver
        res = await app.command('update-habit').execute({ ...payload, archived: $('hArchived').checked }, opts)
      } else {
        res = await app.command('create-habit').execute(payload, { idempotencyKey: crypto.randomUUID() })
      }
      if (epoch !== state.authEpoch) return
      const saved = extractSavedRow(res)
      const sid = recordIdOf(saved) || res?.recordId || state.editingId
      $('habitDialog').close()
      if (sid) {
        const existing = state.habits.find((h) => recordIdOf(h) === sid)
        const merged = {
          ...(existing || {}),
          ...payload,
          archived: wasEdit ? $('hArchived').checked : false,
          ...(saved || {}),
          id: sid,
          _wf_record_id: sid,
        }
        state.habits = wasEdit
          ? state.habits.map((h) => (recordIdOf(h) === sid ? merged : h))
          : [...state.habits.filter((h) => recordIdOf(h) !== sid), merged]
      }
      setBanner(wasEdit ? 'Habit updated.' : 'Habit added.')
      if (!wasEdit && state.tab === 'archived') setTab('active')
      else renderAll()
    } catch (error) {
      if (epoch === state.authEpoch) {
        errEl.textContent = error?.message || 'Could not save habit.'
        errEl.hidden = false
      }
    } finally {
      $('habitSubmitBtn').disabled = false
    }
  }

  $('deleteDialogClose').onclick = () => $('deleteDialog').close()
  $('deleteCancelBtn').onclick = () => $('deleteDialog').close()
  $('deleteConfirmBtn').onclick = async () => {
    const habit = state.deletingHabit
    const hid = recordIdOf(habit)
    if (!hid || !state.user) return
    const epoch = state.authEpoch
    $('deleteConfirmBtn').disabled = true
    $('deleteError').hidden = true
    try {
      const related = await fetchAllCheckinsForHabit(hid)
      if (epoch !== state.authEpoch) return
      for (const c of related) {
        const cid = recordIdOf(c)
        if (!cid) continue
        const opts = { recordId: cid, idempotencyKey: crypto.randomUUID() }
        const ver = versionOf(c)
        if (ver !== undefined) opts.expectedVersion = ver
        await app.command('undo-checkin').execute({}, opts)
        if (epoch !== state.authEpoch) return
        state.checkins = state.checkins.filter((row) => recordIdOf(row) !== cid)
      }
      const delOpts = { recordId: hid, idempotencyKey: crypto.randomUUID() }
      const hver = versionOf(habit)
      if (hver !== undefined) delOpts.expectedVersion = hver
      await app.command('delete-habit').execute({}, delOpts)
      if (epoch !== state.authEpoch) return
      state.habits = state.habits.filter((h) => recordIdOf(h) !== hid)
      $('deleteDialog').close()
      setBanner('Habit deleted.')
      renderAll()
    } catch (error) {
      if (epoch === state.authEpoch) {
        $('deleteError').textContent = error?.message || 'Could not delete habit.'
        $('deleteError').hidden = false
        renderAll()
      }
    } finally {
      $('deleteConfirmBtn').disabled = false
    }
  }

  const authDialog = $('authDialog')
  $('signInBtn').onclick = () => openAuthDialog(null)
  $('authCloseBtn').onclick = () => authDialog.close()
  $('authChangeEmailBtn').onclick = () => { resetAuthDialogToEmail(); $('authEmail').focus() }
  $('signOutBtn').onclick = async () => {
    state.authEpoch += 1
    try { await app.auth?.signOut() } catch {}
    if (unsubHabits) { unsubHabits(); unsubHabits = null }
    if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }
    state.user = null
    state.habits = []
    state.checkins = []
    state.today = todayIso()
    state.sampleHabits = makeSampleHabits()
    state.sampleCheckins = makeSampleCheckins(state.today)
    $('authEmail').value = ''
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
    $('authEmail').removeAttribute('aria-invalid')
    $('authCode').removeAttribute('aria-invalid')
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
        const code = $('authCode').value.replace(/\s+/g, '')
        if (!/^\d{6}$/.test(code)) {
          errEl.textContent = 'Enter the 6-digit sign-in code.'
          errEl.hidden = false
          $('authCode').setAttribute('aria-invalid', 'true')
          $('authCode').focus()
          return
        }
        const verified = await app.auth.verifyCode({ email: state.pendingEmail, code })
        state.authEpoch += 1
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

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshDayIfRolledOver()
  })
  setInterval(refreshDayIfRolledOver, 60_000)

  window.addEventListener('pagehide', () => {
    if (unsubHabits) { unsubHabits(); unsubHabits = null }
    if (unsubCheckins) { unsubCheckins(); unsubCheckins = null }
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      refreshDayIfRolledOver()
      syncSubscriptions()
    }
  })
}

wireEvents()
