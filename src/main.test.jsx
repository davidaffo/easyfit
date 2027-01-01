// @vitest-environment jsdom
import React from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { DATABASE_NAME, STATE_STORE } from './data/storage.js';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App, applyExercisePrescriptionLimits, applyRepLimit } from './main.jsx';
import { ENGINE_VERSION, generateWorkout, getWorkoutCompletionInsights, startWorkout } from './engine/generator.js';
import { exercises } from './data/exercises.js';
import { serializeBackup } from './data/backup.js';

const profile = {
  goal: 'muscle',
  level: 'intermediate',
  equipment: ['bodyweight', 'dumbbells', 'bench', 'barbell', 'rack', 'cables', 'machines', 'pullup'],
  loadInventory: {
    dumbbells: [10, 12], kettlebell: [], barbell: [20, 40, 60], ezbar: [], machines: [20, 30], cables: [10, 15],
  },
  trainingAdaptation: {},
  duration: 45,
  trainingStyle: 'balanced',
  targetRir: 2,
  setCaps: { compound: 3, accessory: 4 },
  setCapsVersion: 2,
  exerciseOverrides: {},
  cloud: { webDavUrl: '', webDavUsername: '' },
  split: 'adaptive',
  exerciseLanguage: 'en',
  exerciseFilters: { essentialCatalog: true, preferLoadedVariants: true, excludeDirectCore: false, excludeCalves: false },
  preferences: {},
};

test('rep limit rounds the proposed load to the nearest available weight and preserves completed sets', () => {
  const completed = { done: true, targetReps: 12, targetWeight: 10, reps: 12, weight: 10 };
  const pending = { done: false, targetReps: 12, targetWeight: 10, reps: 12, weight: 10 };
  const item = { sets: [completed, pending] };
  const limits = { minReps: 8, maxReps: 8 };
  const result = applyRepLimit(item, 8, limits, [10, 14, 18]);
  expect(result.sets[0]).toEqual(completed);
  expect(result.sets[1]).toMatchObject({ targetReps: 8, reps: 8, targetWeight: 14, weight: 14 });
  expect(applyRepLimit(item, 8, limits, []).sets[1].targetWeight).toBe(10);
});

async function stored(key) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STATE_STORE).objectStore(STATE_STORE).get(key);
      request.onsuccess = () => resolve(request.result === undefined ? null : JSON.stringify(request.result));
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

async function renderApp() {
  const result = render(<App/>);
  await waitFor(() => expect(screen.queryByText('Caricamento archivio…')).toBeNull());
  return result;
}

function saveState({ workout = null, history = [], savedProfile = profile } = {}) {
  localStorage.setItem('easyfit-profile', JSON.stringify(savedProfile));
  localStorage.setItem('easyfit-history', JSON.stringify(history));
  if (workout) localStorage.setItem('easyfit-workout', JSON.stringify(workout));
}

function activeWorkout(extra = {}) {
  const generated = generateWorkout(profile, [], { now: 1700000000000, variation: 81, duration: 45 });
  return { ...startWorkout(generated, Date.now()), ...extra };
}

function readyWorkout(extra = {}) {
  const workout = activeWorkout(extra);
  return {
    ...workout,
    exercises: workout.exercises.map((item) => ({
      ...item,
      needsInitialLoad: false,
      needsInitialReps: false,
      sets: item.sets.map((set) => ({
        ...set,
        weight: set.weight ?? 10,
        targetWeight: set.targetWeight ?? 10,
      })),
    })),
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
  const values = new Map();
  const storage = {
    clear: () => values.clear(),
    getItem: (key) => values.has(key) ? values.get(key) : null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value)),
    get length() { return values.size; },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  vi.stubGlobal('localStorage', storage);
  localStorage.clear();
});

afterEach(cleanup);

describe('restore during initial setup', () => {
  test('imports a device backup and retains the restored session after reload', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const workout = readyWorkout();
    const completed = { ...readyWorkout(), id: 'previous-session', completedAt: Date.now() - 86400000 };
    const serialized = serializeBackup({ profile, history: [completed], workout });
    const file = new File([serialized], 'backup.json', { type: 'application/json' });
    file.text = async () => serialized;
    const app = await renderApp();
    await user.upload(screen.getByLabelText('Ripristina dal dispositivo'), file);
    await waitFor(() => expect(screen.queryByText('Hai già un backup?')).toBeNull());
    expect(JSON.parse(await stored('easyfit-history'))[0].id).toBe('previous-session');
    expect(JSON.parse(await stored('easyfit-workout')).id).toBe(workout.id);
    app.unmount();
    await renderApp();
    expect(screen.queryByText('Configura in 60 secondi')).toBeNull();
    expect(JSON.parse(await stored('easyfit-workout')).id).toBe(workout.id);
  });

  test('rejects an invalid device backup without creating a profile', async () => {
    const user = userEvent.setup();
    await renderApp();
    const file = new File(['invalid'], 'backup.json', { type: 'application/json' });
    file.text = async () => 'invalid';
    await user.upload(screen.getByLabelText('Ripristina dal dispositivo'), file);
    expect(screen.getByRole('alert').textContent).toContain('JSON valido');
    expect(await stored('easyfit-profile')).toBeNull();
    expect(screen.getByText('Configura in 60 secondi')).toBeTruthy();
  });

  test('cloud failures leave setup intact and a successful retry restores without uploading', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: true, text: async () => serializeBackup({ profile, history: [], workout: null }) });
    vi.stubGlobal('fetch', fetcher);
    await renderApp();
    await user.click(screen.getByRole('button', { name: /Ripristina da Nextcloud/ }));
    const dialog = screen.getByRole('dialog', { name: 'Backup Nextcloud' });
    expect(within(dialog).queryByRole('button', { name: /Carica/ })).toBeNull();
    await user.type(within(dialog).getByLabelText('INDIRIZZO NEXTCLOUD'), 'https://cloud.example.com');
    await user.type(within(dialog).getByLabelText('NOME UTENTE NEXTCLOUD'), 'utente');
    await user.type(within(dialog).getByLabelText('APP PASSWORD'), 'secret');
    await user.click(within(dialog).getByRole('button', { name: 'Ripristina dal cloud' }));
    expect(await screen.findByText('Nessun backup Easyfit trovato su Nextcloud.')).toBeTruthy();
    expect(await stored('easyfit-profile')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Ripristina dal cloud' }));
    await waitFor(() => expect(screen.queryByText('Hai già un backup?')).toBeNull());
    const saved = JSON.parse(await stored('easyfit-profile'));
    expect(saved.cloud).toEqual({ webDavUrl: 'https://cloud.example.com', webDavUsername: 'utente' });
    expect(JSON.stringify(saved)).not.toContain('secret');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe('critical workout lifecycle', () => {
  test.each([ENGINE_VERSION, ENGINE_VERSION - 1])('a saved preview from engine v%s is fully recalculated on reload and reopening', async (version) => {
    const user = userEvent.setup();
    const savedAt = Date.now() - 60_000;
    const preview = generateWorkout(profile, [], { now: savedAt, duration: 30, targets: ['chest'] });
    preview.engine.version = version;
    preview.exercises.forEach((item) => item.sets.forEach((set) => {
      set.targetReps = 99;
      set.reps = 99;
    }));
    saveState({ workout: preview });
    const { unmount } = await renderApp();
    await waitFor(async () => expect(JSON.parse(await stored('easyfit-workout')).createdAt).toBeGreaterThan(savedAt));
    const refreshed = JSON.parse(await stored('easyfit-workout'));
    expect(refreshed.engine.version).toBe(ENGINE_VERSION);
    expect(refreshed.duration).toBe(30);
    expect(refreshed.startedAt).toBeFalsy();
    expect(refreshed.exercises.every((item) => item.sets.every((set) => set.targetReps < 99 && set.reps < 99))).toBe(true);
    expect(refreshed.targetMuscles.some((muscle) => muscle !== 'chest')).toBe(true);

    const reopenedAt = Date.now() + 1000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(reopenedAt);
    await user.click(screen.getByRole('button', { name: 'Anteprima workout' }));
    const reopened = JSON.parse(await stored('easyfit-workout'));
    expect(reopened.createdAt).toBe(reopenedAt);
    expect(reopened.duration).toBe(30);
    expect(reopened.startedAt).toBeFalsy();
    await user.click(screen.getByRole('button', { name: 'Inizia workout' }));
    const started = JSON.parse(await stored('easyfit-workout'));
    expect(started.exercises).toEqual(reopened.exercises);
    expect(started.startedAt).toBe(reopenedAt);
    unmount();
    nowSpy.mockRestore();
  });

  test('a bench row offers and accepts a distinct standing dumbbell row', async () => {
    const user = userEvent.setup();
    const workout = readyWorkout();
    const supportedRow = exercises.find((exercise) => exercise.wgerId === 81);
    workout.exercises = [{
      ...workout.exercises[0], exerciseId: supportedRow.id, exerciseSnapshot: supportedRow,
    }];
    saveState({ workout });
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    await user.click(screen.getByRole('button', { name: `Opzioni per ${supportedRow.name}` }));
    await user.click(screen.getByRole('button', { name: /Sostituisci con uno simile/ }));
    const picker = screen.getByRole('dialog', { name: `Sostituisci ${supportedRow.name}` });
    expect(within(picker).getByRole('button', { name: /Chest-Supported Dumbbell Row/ })).toBeTruthy();
    expect(within(picker).getByRole('button', { name: /Standing Dumbbell Row \(Underhand\)/ })).toBeTruthy();
    await user.click(within(picker).getByRole('button', { name: /^Standing Dumbbell RowSchiena/ }));
    expect(JSON.parse(await stored('easyfit-workout')).exercises[0].exerciseId).toBe('wger-508');
  });

  test.each([[[11, 11], '+14%'], [[14, 14], '-11%'], [[13, 12], null]])('completion volume compares actual reps with the previous %s-rep sets', async (previousReps, expectedChange) => {
    const user = userEvent.setup();
    const workout = readyWorkout();
    const exercise = workout.exercises.find((item) => item.exerciseSnapshot.loadType === 'external');
    const completedSet = (reps) => ({
      ...exercise.sets[0], targetReps: 11, reps, targetWeight: 60, weight: 60,
      targetRir: 2, rir: 2, done: true,
    });
    workout.exercises = [{ ...exercise, sets: [completedSet(13), completedSet(12)] }];
    saveState({ workout, history: [{
      id: 'previous-actual-volume', completedAt: Date.now() - 864e5,
      exercises: [{ ...exercise, sets: previousReps.map(completedSet) }],
    }] });
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    await user.click(screen.getByRole('button', { name: 'Termina workout' }));
    const summary = screen.getByRole('dialog', { name: 'Riepilogo workout completato' });
    if (expectedChange) {
      expect(within(summary).getByText(new RegExp(`volume ${expectedChange.replace('+', '\\+')}`))).toBeTruthy();
    } else {
      expect(within(summary).queryByText(/ · volume /)).toBeNull();
    }
    expect(within(summary).getByText(`Reps effettive: 13 + 12 · precedenti: ${previousReps.join(' + ')}`)).toBeTruthy();
    const savedHistory = JSON.parse(await stored('easyfit-history'));
    expect(savedHistory.at(-1).exercises[0].sets.map((set) => set.reps)).toEqual([13, 12]);
    const insight = getWorkoutCompletionInsights(savedHistory.at(-1), savedHistory.slice(0, -1)).items[0];
    expect(insight.currentVolume).toBe(25 * 60);
    expect(insight.previousVolume).toBe(previousReps.reduce((sum, reps) => sum + reps, 0) * 60);
    if (!expectedChange) expect(insight.volumeChange).toBe(0);
  });

  test.each([0, 1])('a small volume shortfall does not ask for recalibration (extra reps: %s)', async (extraReps) => {
    const user = userEvent.setup();
    const workout = readyWorkout();
    const exercise = workout.exercises[0];
    workout.exercises = [{ ...exercise, sets: exercise.sets.map((set, index, sets) => ({
      ...set,
      done: index < sets.length - 1,
      rir: index < sets.length - 1 ? set.targetRir : null,
      reps: set.targetReps + (index === 0 ? extraReps : index === sets.length - 1 ? -1 : 0),
    })) }];
    saveState({ workout });
    const { container } = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    const checks = container.querySelectorAll('.set-check');
    await user.click(checks[checks.length - 1]);
    await user.click(screen.getByRole('button', { name: /2.*Due/ }));
    expect(screen.queryByRole('dialog', { name: 'Gestisci volume sotto target' })).toBeNull();
    const saved = JSON.parse(await stored('easyfit-workout'));
    expect(saved.exercises[0].sets.every((set) => set.done)).toBe(true);
    expect(saved.exercises[0].underperformanceDecision).not.toBe('pending');
  });

  test.each([null, 2])('increasing load and changing 13 reps to 8 then completing 10 does not ask about fatigue (RIR: %s)', async (rir) => {
    const user = userEvent.setup();
    const workout = readyWorkout();
    const exercise = workout.exercises.find((item) => item.exerciseSnapshot.loadType === 'external');
    workout.exercises = [{ ...exercise, sets: [{
      ...exercise.sets[0], done: false, weight: 30, targetWeight: 30,
      reps: 13, targetReps: 13, targetRir: 2, rir,
    }] }];
    const loadInventory = Object.fromEntries(Object.entries(profile.loadInventory).map(([key, loads]) => [key, [...loads, 35]]));
    saveState({ workout, savedProfile: { ...profile, loadInventory } });
    const { container } = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    const weight = screen.getByRole('combobox', { name: 'Peso set 1' });
    const reps = screen.getByRole('textbox', { name: 'Ripetizioni set 1' });
    await user.selectOptions(weight, '35');
    await user.click(reps);
    await user.type(reps, '8');
    await user.tab();
    await user.click(reps);
    await user.type(reps, '10');
    await user.tab();
    await user.click(container.querySelector('.set-check'));
    if (rir == null) await user.click(screen.getByRole('button', { name: /2.*Due/ }));
    expect(screen.queryByRole('dialog', { name: 'Gestisci volume sotto target' })).toBeNull();
    const saved = JSON.parse(await stored('easyfit-workout')).exercises[0];
    expect(saved.sets[0]).toMatchObject({ done: true, weight: 35, reps: 10, targetWeight: 30, targetReps: 13 });
    expect(saved.underperformanceDecision).not.toBe('pending');
  });

  test('generation previews the workout and only the start button starts it', async () => {
    const user = userEvent.setup();
    saveState();
    const { container, unmount } = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Genera workout' }));
    expect(screen.getByRole('button', { name: 'Inizia workout' })).toBeTruthy();
    expect(container.querySelector('.preview-sets')).toBeTruthy();
    expect(container.querySelector('.set-check')).toBeNull();
    let saved = JSON.parse(await stored('easyfit-workout'));
    expect(saved.startedAt).toBeFalsy();
    expect(saved.exercises.every((item) => item.sets.every((set) => !set.done))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Rigenera anteprima' }));
    expect(JSON.parse(await stored('easyfit-workout')).startedAt).toBeFalsy();
    await user.click(screen.getByRole('button', { name: 'Torna alla home' }));
    unmount();
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Anteprima workout' }));
    saved = JSON.parse(await stored('easyfit-workout'));
    expect(saved.startedAt).toBeFalsy();
    const earliestStart = Date.now();
    await user.click(screen.getByRole('button', { name: 'Inizia workout' }));
    await waitFor(async () => expect(JSON.parse(await stored('easyfit-workout')).startedAt).toBeGreaterThanOrEqual(earliestStart));
    expect(screen.getByRole('button', { name: 'Termina workout' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Inizia workout' })).toBeNull();
  });

  test.each(['first', 'last'])('a %s-set shortfall asks whether to recalibrate or preserve the prescription', async (failedPosition) => {
    const user = userEvent.setup();
    const workout = readyWorkout();
    const exercise = workout.exercises[0];
    workout.exercises = [{
      ...exercise,
      sets: exercise.sets.map((set, index, sets) => ({
        ...set,
        done: index < sets.length - 1,
        rir: index < sets.length - 1 ? set.targetRir : null,
        reps: index === (failedPosition === 'first' ? 0 : sets.length - 1) ? 0 : set.targetReps,
      })),
    }];
    saveState({ workout });
    const { container } = await renderApp();

    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    const checks = container.querySelectorAll('.set-check');
    await user.click(checks[checks.length - 1]);
    await user.click(screen.getByRole('button', { name: /2.*Due/ }));

    expect(screen.getByRole('dialog', { name: 'Gestisci volume sotto target' })).toBeTruthy();
    expect(screen.getByText(/obiettivo non completato/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Ero solo stanco/ }));
    await waitFor(async () => {
      const saved = JSON.parse(await stored('easyfit-workout'));
      expect(saved.exercises[0].underperformanceDecision).toBe('maintain');
    });
  });

  test('an active old-engine workout is conservatively migrated on startup', async () => {
    const oldWorkout = activeWorkout();
    oldWorkout.engine.version = ENGINE_VERSION - 1;
    oldWorkout.exercises[0].sets[0] = { ...oldWorkout.exercises[0].sets[0], done: true, reps: 7, rir: 1 };
    const protectedSet = structuredClone(oldWorkout.exercises[0].sets[0]);
    saveState({ workout: oldWorkout });

    await renderApp();

    await waitFor(async () => expect(JSON.parse(await stored('easyfit-workout')).engine.version).toBe(ENGINE_VERSION));
    const migrated = JSON.parse(await stored('easyfit-workout'));
    expect(migrated.startedAt).toBe(oldWorkout.startedAt);
    const protectedExercise = migrated.exercises.find((item) => item.exerciseId === oldWorkout.exercises[0].exerciseId);
    expect(protectedExercise.sets[0]).toEqual(protectedSet);
  });

  test('an active workout survives navigation and reload state without exposing generation', async () => {
    const user = userEvent.setup();
    saveState({ workout: activeWorkout({ restEndsAt: Date.now() + 60_000 }) });
    await renderApp();

    expect(screen.getByRole('heading', { name: /Workoutin pausa/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Genera workout' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    expect(screen.getByText('RECUPERO')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Metti in pausa e torna indietro' }));
    await waitFor(async () => expect(JSON.parse(await stored('easyfit-workout')).pausedAt).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    expect(screen.getByText('RECUPERO')).toBeTruthy();
    await waitFor(async () => {
      const resumed = JSON.parse(await stored('easyfit-workout'));
      expect(resumed.pausedAt).toBeNull();
      expect(resumed.pausedDurationMs).toBeGreaterThanOrEqual(0);
    });
  });

  test('a partial workout archives in IndexedDB even when localStorage is full', async () => {
    const user = userEvent.setup();
    const workout = activeWorkout();
    workout.exercises[0].sets[0] = { ...workout.exercises[0].sets[0], done: true, rir: 2 };
    saveState({ workout });
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    await user.click(screen.getByRole('button', { name: /Termina workout/ }));
    expect(confirmation).toHaveBeenCalledOnce();
    expect(screen.getByText(/serie completate/)).toBeTruthy();

    confirmation.mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: /Termina workout/ }));
    await waitFor(async () => {
      const history = JSON.parse(await stored('easyfit-history'));
      expect(history).toHaveLength(1);
      expect(history[0].completionRate).toBeGreaterThan(0);
      expect(history[0].completionRate).toBeLessThan(1);
      expect(history[0].sessionDurationSeconds).toBeGreaterThanOrEqual(0);
      expect(await stored('easyfit-workout')).toBeNull();
    });
    const summary = screen.getByRole('dialog', { name: 'Riepilogo workout completato' });
    expect(within(summary).getByText('Nuovi riferimenti salvati.')).toBeTruthy();
    expect(within(summary).getByText('Andamento esercizi')).toBeTruthy();
    expect(within(summary).getByText('record personali')).toBeTruthy();
    expect(within(summary).queryByText('RIR centrato ±1')).toBeNull();
    expect(within(summary).queryByText(/^serie$/i)).toBeNull();
    expect(within(summary).queryByText(/^ripetizioni$/i)).toBeNull();
    await user.click(within(summary).getByRole('button', { name: 'Continua' }));
    expect(screen.queryByRole('dialog', { name: 'Riepilogo workout completato' })).toBeNull();
  });

  test('a storage failure keeps the completed workout active and does not create a partial archive', async () => {
    const user = userEvent.setup();
    const workout = activeWorkout();
    workout.exercises[0].sets[0] = { ...workout.exercises[0].sets[0], done: true, rir: 2 };
    saveState({ workout });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await renderApp();
    const { IDBObjectStore } = await import('fake-indexeddb');
    const originalPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (value, key) {
      if (key === 'easyfit-history') throw new DOMException('Write failed', 'UnknownError');
      return originalPut.call(this, value, key);
    });

    await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
    await user.click(screen.getByRole('button', { name: /Termina workout/ }));

    expect(await screen.findByText(/Workout non archiviato/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Termina workout/ })).toBeTruthy();
    expect(await stored('easyfit-workout')).not.toBeNull();
    expect(JSON.parse(await stored('easyfit-history'))).toHaveLength(0);
  });

  test('completion offers an optional Nextcloud backup containing the newly archived workout', async () => {
    const user = userEvent.setup();
    const workout = readyWorkout();
    workout.exercises[0].sets[0] = { ...workout.exercises[0].sets[0], done: true, rir: 2 };
    saveState({ workout, savedProfile: { ...profile, cloud: { webDavUrl: 'https://cloud.example.com', webDavUsername: 'utente' } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetcher = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetcher);
    try {
      await renderApp();
      await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
      await user.click(screen.getByRole('button', { name: /Termina workout/ }));
      const summary = await screen.findByRole('dialog', { name: 'Riepilogo workout completato' });
      expect(within(summary).getByText('Vuoi fare un backup su Nextcloud?')).toBeTruthy();
      expect(fetcher).not.toHaveBeenCalled();
      await user.click(within(summary).getByRole('button', { name: 'Sì, fai il backup' }));
      const dialog = screen.getByRole('dialog', { name: 'Backup Nextcloud' });
      expect(within(dialog).getByLabelText('INDIRIZZO NEXTCLOUD').value).toBe('https://cloud.example.com');
      expect(within(dialog).getByLabelText('NOME UTENTE NEXTCLOUD').value).toBe('utente');
      expect(within(dialog).queryByRole('button', { name: 'Ripristina dal cloud' })).toBeNull();
      expect(fetcher).not.toHaveBeenCalled();
      await user.type(within(dialog).getByLabelText('APP PASSWORD'), 'secret');
      await user.click(within(dialog).getByRole('button', { name: 'Carica / sovrascrivi' }));
      await screen.findByText('Backup caricato su Nextcloud');
      expect(screen.queryByRole('dialog', { name: 'Backup Nextcloud' })).toBeNull();
      const uploaded = JSON.parse(fetcher.mock.calls.find(([, options]) => options.method === 'PUT')[1].body);
      expect(uploaded.payload.history).toHaveLength(1);
      expect(uploaded.payload.history[0].id).toBe(workout.id);
      expect(uploaded.payload.workout).toBeNull();
      expect(uploaded.payload.profile.trainingAdaptation).toEqual(JSON.parse(await stored('easyfit-profile')).trainingAdaptation);
      expect(JSON.stringify(uploaded)).not.toContain('secret');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

test('a manually added dumbbell load is immediately visible and persisted', async () => {
  const user = userEvent.setup();
  saveState({ savedProfile: { ...profile, loadInventory: { ...profile.loadInventory, dumbbells: [] } } });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Impostazioni' }));
  const input = screen.getByRole('spinbutton', { name: 'Peso disponibile per Manubri' });
  await user.type(input, '12.5');
  await user.click(within(input.closest('form')).getByRole('button', { name: 'Aggiungi' }));
  expect(screen.getByRole('button', { name: 'Rimuovi 12.5 kg' })).toBeTruthy();
  await waitFor(async () => expect(JSON.parse(await stored('easyfit-profile')).loadInventory.dumbbells).toContain(12.5));
});

test('training style replaces global RIR and set-cap controls and persists as one choice', async () => {
  const user = userEvent.setup();
  saveState();
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Impostazioni' }));
  expect(screen.getByRole('heading', { name: 'Stile di allenamento' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'RIR target' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Limite serie per esercizio' })).toBeNull();
  await user.click(screen.getByRole('button', { name: /Essenziale intenso/ }));
  await waitFor(async () => expect(JSON.parse(await stored('easyfit-profile')).trainingStyle).toBe('intense'));
});

test('defaults existing profiles to eight weeks and persists a new rotation duration', async () => {
  const user = userEvent.setup();
  saveState({ workout: generateWorkout(profile, []) });
  const app = await renderApp();
  await user.click(screen.getByRole('button', { name: 'Impostazioni' }));
  const duration = screen.getByRole('combobox', { name: 'Durata del blocco' });
  expect(duration.value).toBe('8');
  await user.selectOptions(duration, '12');
  await waitFor(async () => {
    expect(JSON.parse(await stored('easyfit-profile')).rotationWeeks).toBe(12);
    expect(JSON.parse(await stored('easyfit-workout')).exercises[0].rotation.weeks).toBe(12);
  });
  app.unmount();
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Impostazioni' }));
  expect(screen.getByRole('combobox', { name: 'Durata del blocco' }).value).toBe('12');
});

test('disabled core and calves never appear in today priorities or stimulus details', async () => {
  const user = userEvent.setup();
  saveState({ savedProfile: {
    ...profile,
    exerciseFilters: { ...profile.exerciseFilters, excludeDirectCore: true, excludeCalves: true },
  } });
  await renderApp();
  expect(screen.getByText('MUSCOLI PRIORITARI')).toBeTruthy();
  expect(screen.queryByText('PIÙ RECUPERATI')).toBeNull();
  expect(screen.queryByText('Core')).toBeNull();
  expect(screen.queryByText('Polpacci')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Vedi stimolo' }));
  expect(screen.queryByText('Core')).toBeNull();
  expect(screen.queryByText('Polpacci')).toBeNull();
});

test('exercise history lists every completed set by session with the newest session first', async () => {
  const user = userEvent.setup();
  const bench = exercises.find((exercise) => exercise.name === 'Bench Press');
  const now = Date.now();
  const session = (id, completedAt, weight, reps, rir) => ({
    id,
    completedAt,
    duration: 45,
    targetMuscles: ['chest'],
    exercises: [{
      exerciseId: bench.id,
      sets: [
        { done: true, weight, reps, targetRir: 2, rir: null },
        { done: true, weight, reps: reps - 1, targetRir: 1, rir },
      ],
    }],
  });
  saveState({ history: [
    session('older', now - 5 * 864e5, 60, 10, 2),
    session('newer', now - 2 * 864e5, 65, 8, 1),
  ] });
  await renderApp();

  await user.click(screen.getByRole('button', { name: 'Progressi' }));
  await user.click(screen.getByRole('button', { name: /Bench Press/ }));
  const dialog = screen.getByRole('dialog', { name: /Storico Bench Press/ });
  const sessions = dialog.querySelectorAll('.exercise-session-list article');
  expect(sessions).toHaveLength(2);
  expect(sessions[0].textContent).toContain('65 kg');
  expect(sessions[0].textContent).toContain('RIR');
  expect(sessions[0].textContent).toContain('1');
  expect(sessions[1].textContent).toContain('60 kg');
  expect(dialog.querySelectorAll('.exercise-set-history-row')).toHaveLength(4);
  expect(sessions[0].textContent).toContain('target');
});

test('bodyweight-only onboarding warns about reduced coverage but does not trap the user', async () => {
  const user = userEvent.setup();
  await renderApp();
  await user.click(screen.getByRole('button', { name: /Configura in 60 secondi/ }));
  await user.click(screen.getByRole('button', { name: /Continua/ }));
  await user.click(screen.getByRole('button', { name: /Manubri/ }));
  await user.click(screen.getByRole('button', { name: /Panca$/ }));
  expect(screen.getByText(/Attrezzatura incompleta/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Continua/ }));
  expect(screen.getByRole('heading', { name: 'Ultimi dettagli' })).toBeTruthy();
});

test('loading filters malformed history without silently overwriting the original storage value', async () => {
  localStorage.setItem('easyfit-profile', JSON.stringify(profile));
  const original = JSON.stringify([{ legacy: true, raw: 'preserve-for-recovery' }]);
  localStorage.setItem('easyfit-history', original);
  await renderApp();
  await waitFor(() => expect(screen.getByRole('heading', { name: /Ciao, sei pronto/ })).toBeTruthy());
  expect(await stored('easyfit-history')).toBe(original);
});

test('changing prescription limits never rewrites completed-set evidence', () => {
  const item = {
    targetRir: 2,
    repRange: { min: 8, max: 12 },
    sets: [
      { done: true, reps: 7, targetReps: 8, targetRir: 2, rir: null, weight: 60 },
      { done: false, reps: 8, targetReps: 8, targetRir: 2, rir: null, weight: 60 },
    ],
  };
  const updated = applyExercisePrescriptionLimits(item, { minReps: 10, maxReps: 15, maxSets: 4, targetRir: 0 });
  expect(updated.sets[0]).toEqual(item.sets[0]);
  expect(updated.sets[1]).toMatchObject({ done: false, reps: 10, targetReps: 10, targetRir: 0 });
  expect(updated.targetRir).toBe(0);
});

test('editing a set replaces the selected number and propagates only to later unfinished sets', async () => {
  const user = userEvent.setup();
  saveState({ workout: readyWorkout() });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
  const firstCard = screen.getAllByRole('article')[0];
  const first = within(firstCard).getByRole('textbox', { name: 'Ripetizioni set 1' });
  const second = within(firstCard).getByRole('textbox', { name: 'Ripetizioni set 2' });
  const third = within(firstCard).getByRole('textbox', { name: 'Ripetizioni set 3' });
  const firstValue = first.value;
  await user.click(second);
  await user.type(second, '6');
  await user.tab();
  expect(first.value).toBe(firstValue);
  expect(second.value).toBe('6');
  expect(third.value).toBe('6');
  const saved = JSON.parse(await stored('easyfit-workout'));
  expect(saved.exercises[0].sets[0].reps).toBe(Number(firstValue));
  expect(saved.exercises[0].sets[1].reps).toBe(6);
  expect(saved.exercises[0].sets[2].reps).toBe(6);
});

test('work sets can be appended and the final unfinished set removed manually', async () => {
  const user = userEvent.setup();
  saveState({ workout: readyWorkout() });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
  const firstCard = screen.getAllByRole('article')[0];
  const originalInputs = within(firstCard).getAllByRole('textbox', { name: /Ripetizioni set/ }).length;
  await user.click(within(firstCard).getByRole('button', { name: '+ Serie' }));
  expect(within(firstCard).getAllByRole('textbox', { name: /Ripetizioni set/ })).toHaveLength(originalInputs + 1);
  await user.click(within(firstCard).getByRole('button', { name: '− Serie' }));
  expect(within(firstCard).getAllByRole('textbox', { name: /Ripetizioni set/ })).toHaveLength(originalInputs);
});

test('an exercise can be added explicitly after workout generation', async () => {
  const user = userEvent.setup();
  const workout = readyWorkout();
  saveState({ workout });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
  await user.click(screen.getByRole('button', { name: "Scegli un'alternativa adattiva" }));
  const refreshDialog = screen.getByRole('dialog', { name: "Scegli un'alternativa adattiva" });
  const refreshedChoice = refreshDialog.querySelector('.refresh-type-list button');
  expect(refreshedChoice).toBeTruthy();
  await user.click(refreshedChoice);
  const refreshedCount = JSON.parse(await stored('easyfit-workout')).exercises.length;
  await user.click(screen.getAllByRole('button', { name: /Opzioni per/ })[0]);
  expect(screen.getByRole('button', { name: /Rimuovi da questo workout/ })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Chiudi' }));
  await user.click(screen.getByRole('button', { name: 'Aggiungi esercizio' }));
  const dialog = screen.getByRole('dialog', { name: 'Aggiungi esercizio' });
  const choice = dialog.querySelector('.similar-list button');
  expect(choice).toBeTruthy();
  await user.click(choice);
  await waitFor(async () => expect(JSON.parse(await stored('easyfit-workout')).exercises.length).toBe(refreshedCount + 1));
  expect(screen.getByText('Esercizio aggiunto alla scheda')).toBeTruthy();
});

test('excluding an exercise requires choosing and installs a similar replacement', async () => {
  const user = userEvent.setup();
  const workout = activeWorkout();
  const excludedId = workout.exercises[0].exerciseId;
  saveState({ workout });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
  await user.click(screen.getAllByRole('button', { name: /Opzioni per/ })[0]);
  await user.click(screen.getByRole('button', { name: /Non proporre più/ }));
  const dialog = screen.getByRole('dialog', { name: /Sostituisci/ });
  const choice = dialog.querySelector('.similar-list button');
  expect(choice).toBeTruthy();
  await user.click(choice);
  await waitFor(async () => {
    expect(JSON.parse(await stored('easyfit-profile')).preferences[excludedId]).toBe('exclude');
    expect(JSON.parse(await stored('easyfit-workout')).exercises.some((item) => item.exerciseId === excludedId)).toBe(false);
  });
});

test('reducing max sets preserves completed evidence but removes future excess sets', () => {
  const item = {
    targetRir: 2,
    repRange: { min: 8, max: 12 },
    sets: [
      { done: true, reps: 8, targetReps: 8, targetRir: 2, rir: 2 },
      { done: false, reps: 8, targetReps: 8, targetRir: 2, rir: null },
      { done: false, reps: 8, targetReps: 8, targetRir: 2, rir: null },
    ],
  };
  const updated = applyExercisePrescriptionLimits(item, { minReps: 8, maxReps: 12, maxSets: 1, targetRir: 2 });
  expect(updated.sets).toEqual([item.sets[0]]);
});

test('activity opens the complete workout register', async () => {
  const user = userEvent.setup();
  const workout = readyWorkout();
  workout.id = 'archived-register';
  workout.completedAt = Date.now() - 864e5;
  workout.exercises[0].sets[0] = { ...workout.exercises[0].sets[0], reps: 9, weight: 20, done: true, rir: 1 };
  saveState({ history: [workout] });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Progressi' }));
  await user.click(screen.getByRole('button', { name: 'Attività' }));
  await user.click(screen.getByRole('button', { name: /Apri registro allenamento/ }));
  const dialog = screen.getByRole('dialog', { name: 'Registro workout' });
  expect(within(dialog).getAllByRole('table').length).toBe(workout.exercises.length);
  expect(within(dialog).getAllByText('20 kg').length).toBeGreaterThan(0);
});

test('manual supersets persist and skip rest between partners', async () => {
  const user = userEvent.setup();
  const workout = readyWorkout();
  workout.exercises[0].rest = 120;
  workout.exercises[1].rest = 60;
  saveState({ workout });
  await renderApp();
  await user.click(screen.getByRole('button', { name: 'Riprendi allenamento' }));
  await user.click(screen.getAllByRole('button', { name: /Opzioni per/ })[0]);
  await user.click(screen.getByRole('button', { name: /Superserie/ }));
  const sheet = screen.getByRole('dialog', { name: 'Configura superserie' });
  await user.click(within(sheet).getAllByRole('button').find((button) => button.textContent.includes('Aggiungi alla superserie')));
  const saved = JSON.parse(await stored('easyfit-workout'));
  expect(saved.exercises[0].supersetId).toBe(saved.exercises[1].supersetId);
  expect(screen.getAllByLabelText('Superserie 1')).toHaveLength(2);
  const firstCard = screen.getAllByRole('article')[0];
  firstCard.scrollIntoView = vi.fn();
  await user.click(within(firstCard).getAllByRole('button').find((button) => button.classList.contains('set-check')));
  expect(document.querySelector('.rest-timer')).toBeNull();
  expect(JSON.parse(await stored('easyfit-workout')).exercises[0].sets[0].done).toBe(true);
  const secondCard = screen.getAllByRole('article')[1];
  await user.click(within(secondCard).getAllByRole('button').find((button) => button.classList.contains('set-check')));
  expect(document.querySelector('.rest-timer strong').textContent).toBe('2:00');
  expect(firstCard.scrollIntoView).toHaveBeenCalled();
});
