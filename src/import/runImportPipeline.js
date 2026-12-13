// Shared by every import source - physical card (ImportScreen's file
// picker), manual OneDrive sync, and automatic OneDrive auto-sync
// (onedrive/autoSync.js) all converge here once they've each produced the
// same File-shaped array, so grouping, the retention cutoff, worker
// orchestration and persistence are all one code path regardless of where
// the files actually came from or whether a human is watching it run.
//
// Extracted out of ImportScreen.jsx (which used to call setState directly
// throughout) so App.jsx's background auto-sync can drive the exact same
// pipeline without mounting that screen at all - callers pass their own
// `callbacks`, all optional, in place of setState calls. ImportScreen
// passes its real setters; autoSync.js passes none (or just onWorkerReady,
// if it ever needs to cancel on unmount).
import { groupImportFiles } from '../edf/groupImportFiles.js'
import { upsertSummaries } from '../db/nights.js'
import { upsertDetail, pruneOlderThan, getExistingDetailDates, DETAIL_SCHEMA_VERSION } from '../db/detail.js'
import { getMeta, setMeta, updateMeta } from '../db/meta.js'
import { toDateStr } from '../utils/dates.js'
import { computeRetentionCutoff } from '../utils/retentionWindow.js'

export async function runImportPipeline(files, { sourceLabel = 'the selected folder', source, automatic = false, healthInfo = null, callbacks = {} } = {}) {
  const {
    onError,              // (message) => void
    onStageChange,        // (stage) => void - 'reading'|'summaries'|'waveform'|'pruning'|'done'|'idle'
    onWaveformProgress,    // (done, total) => void
    onImportSourceChange,  // (source|null) => void
    onDetailCountChange,   // (count) => void
    onComplete,            // (record, newHistory) => void - fired once, right before the final onStageChange('done')
    onWorkerReady,         // (worker) => void - fired synchronously the moment the worker is created, so a caller that needs to cancel/cleanup (ImportScreen) can stash a reference
  } = callbacks

  if (files.length === 0) {
    onError?.(`No files were found in ${sourceLabel} — please let Claude know this happened so it can be investigated further.`)
    return
  }

  const { strFile, nightFolders, incompleteFolders } = groupImportFiles(files)
  if (!strFile) {
    const sample = files.slice(0, 6).map((f) => f.webkitRelativePath).join(', ')
    onError?.(`Couldn't find STR.edf in ${sourceLabel} — the root should contain STR.edf and DATALOG together. Found ${files.length} file(s). Sample paths: ${sample || '(none)'}`)
    return
  }

  // Only ever parse full waveform detail for nights inside the retention
  // window - see computeRetentionCutoff's own comment. STR.edf is parsed
  // here, on the main thread, purely to compute that cutoff before deciding
  // which DATALOG folders are even worth handing to the worker; the worker
  // re-parses it a moment later as part of its own normal pipeline.
  let cutoff
  try {
    const strBufferForCutoff = await strFile.arrayBuffer()
    cutoff = computeRetentionCutoff(strBufferForCutoff).cutoff
  } catch (err) {
    onError?.(`Couldn't read STR.edf: ${err.message}`)
    return
  }
  const inWindowFolders = nightFolders.filter((n) => n.date >= cutoff)
  const incompleteInWindow = incompleteFolders.filter((f) => f.date >= cutoff)

  const startedAt = Date.now()
  onWaveformProgress?.(0, 0)
  onImportSourceChange?.(source)
  onStageChange?.('reading')

  const storedSchemaVersion = await getMeta('detailSchemaVersion')
  const skipDates = storedSchemaVersion === DETAIL_SCHEMA_VERSION ? [...await getExistingDetailDates()] : []
  const worker = new Worker(new URL('../edf/importWorker.js', import.meta.url), { type: 'module' })
  onWorkerReady?.(worker)

  let summaries = null
  // AIRTRACE-FEATURE: which nights actually got added, plus which of the
  // four file kinds each one had - previously only a bare count survived
  // past this point, so Import History could never say which night it was
  // even talking about, let alone whether e.g. a CSL file was missing for
  // it. Keyed from inWindowFolders (what was actually sent to the worker),
  // not the full nightFolders, since only an in-window date can ever
  // appear in a nightResult below.
  const folderByDate = new Map(inWindowFolders.map((f) => [f.date, f.files]))
  const addedDates = []

  // Deliberately NOT awaited to full completion - this function's own
  // returned promise resolves right after postMessage below, same as the
  // original inline version did (the worker keeps running in the
  // background; everything from here on is reported via the callbacks
  // below, not via this function's return). ImportScreen's own timing for
  // oneDriveSyncing/oneDriveParsing's handoff depends on this exact
  // behavior - see its own comments. A caller that genuinely needs to
  // await true completion (autoSync.js) wraps its own Promise around the
  // onComplete/onError callbacks instead of relying on this function's own
  // returned promise.
  worker.onmessage = async (evt) => {
    const msg = evt.data
    if (msg.type === 'progress') {
      onStageChange?.(msg.stage)
      onWaveformProgress?.(msg.waveformDone, msg.waveformTotal)
      return
    }
    if (msg.type === 'summaries') {
      summaries = msg.summaries
      return
    }
    if (msg.type === 'nightResult') {
      // Persisted one night at a time as it arrives, instead of held in
      // memory for the whole import - this is what actually fixes the
      // memory-pressure crash, not just the retention-window filter above.
      await upsertDetail([{ date: msg.date, ...msg.night }])
      addedDates.push(msg.date)
      return
    }
    if (msg.type === 'error') {
      onError?.(msg.message)
      onStageChange?.('idle')
      onImportSourceChange?.(null)
      worker.terminate()
      return
    }
    if (msg.type === 'done') {
      onStageChange?.('pruning')
      await upsertSummaries(summaries)
      // Reuses the exact same cutoff computed above (not recomputed as a
      // day count) - what got parsed and what gets kept need to agree on
      // the identical boundary, or a folder just parsed could get
      // immediately pruned back out again.
      const pruned = await pruneOlderThan(cutoff)
      onDetailCountChange?.((await getExistingDetailDates()).size)

      // Tagging start point per CLAUDE.md: set exactly once, the moment
      // the *first ever* import completes - never recomputed after that.
      // AIRTRACE-FIX: was getMeta-then-conditional-setMeta - two concurrent
      // "first ever import" runs (plausible: a slow first OneDrive sync
      // plus the user also opening ImportScreen manually) could both read
      // "unset" and both write, which happened to be harmless here since
      // both would write the same current date - but it was the same
      // unprotected shape as the importHistory bug below, so fixed the
      // same way rather than leaving a second copy of the pattern around.
      await updateMeta('tagStartDate', (existing) => existing || toDateStr(new Date()))
      await setMeta('detailSchemaVersion', DETAIL_SCHEMA_VERSION)

      const elapsedMs = Date.now() - startedAt
      const mins = Math.floor(elapsedMs / 60000), secs = Math.round((elapsedMs % 60000) / 1000)
      const durationStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
      const dateStr = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
      const foldersFound = nightFolders.length + incompleteFolders.length
      const record = { date: dateStr, nightsAdded: msg.addedCount, pruned, duration: durationStr, foldersFound }

      // AIRTRACE-FEATURE: each added night's own date plus which of the
      // four tracked file kinds it actually had - SAD is deliberately never
      // included, since groupImportFiles never looks for it at all (see
      // CLAUDE.md: not used anywhere in this app's design), and showing a
      // chip the parser never actually checked would be dishonest, not
      // just unused.
      const nightsAddedDetail = addedDates.map((date) => {
        const nightFiles = folderByDate.get(date) || {}
        return { date, files: ['brp', 'pld', 'eve', 'csl'].filter((k) => !!nightFiles[k]) }
      })

      // AIRTRACE-FIX: this used to be getMeta('importHistory') then a
      // separate setMeta - two independent IndexedDB operations with
      // nothing tying them together. Confirmed live as real, permanent
      // data loss: a night's detail was genuinely imported (upsertDetail
      // succeeded, the real data persisted), yet every importHistory entry
      // around that time said "0 nights added" - a second overlapping
      // import (a later app open, not necessarily the same page/tab)
      // read the same stale history before the first one's write landed,
      // and whichever finished last overwrote the other's entry outright.
      // updateMeta does the read and the write inside one IndexedDB
      // transaction, which the browser serializes across every page/tab
      // on this origin - the second caller's read is guaranteed to see
      // the first caller's already-committed write, not a stale copy.
      const newHistory = await updateMeta('importHistory', (existing) =>
        [{
          date: dateStr,
          nights: `${msg.addedCount} night${msg.addedCount === 1 ? '' : 's'}`,
          automatic,
          source,
          nightsAddedDetail,
          healthInfo,
        }, ...(existing || [])])

      await setMeta('lastImport', record)
      onComplete?.(record, newHistory)

      // Two distinct failure classes, worth telling apart rather than
      // merging into one message: parse errors vs. incomplete folders
      // (caught before parsing is even attempted, see groupImportFiles.js).
      const problems = []
      if (msg.errors.length) problems.push(`${msg.errors.length} night(s) failed to parse: ${msg.errors.map((e) => `${e.date} (${e.message})`).join('; ')}`)
      if (incompleteInWindow.length) problems.push(`${incompleteInWindow.length} night(s) on the card are missing required files, so they can't be imported: ${incompleteInWindow.map((f) => `${f.date} (no ${f.missing.join('/')})`).join('; ')}`)
      if (problems.length) onError?.(problems.join(' — '))

      worker.terminate()
      onStageChange?.('done')
    }
  }
  worker.postMessage({ strFile, nightFolders: inWindowFolders, skipDates })
}
