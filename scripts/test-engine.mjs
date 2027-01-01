import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogExercises, exercises } from '../src/data/exercises.js';
import {
  BACKUP_FILENAME,
  MAX_BACKUP_BYTES,
  buildWebDavFolderUrl,
  buildWebDavFileUrl,
  downloadWebDavBackup,
  parseBackup,
  normalizeNextcloudBaseUrl,
  serializeBackup,
  uploadWebDavBackup,
} from '../src/data/backup.js';
import { getExerciseDetails } from '../src/data/exerciseDetails.js';
import {
  ENGINE_VERSION,
  SESSION_TIME_TOLERANCE_MINUTES,
  addExerciseToWorkout,
  addWorkoutSet,
  calibrateBodyweightPrescription,
  estimatePrescriptionMinutes,
  estimateOneRepMax,
  finalizeWorkoutPerformance,
  generateWorkout,
  generateWorkoutAlternatives,
  getAdaptiveTrainingOverview,
  getAddableExercises,
  getAvailableLoads,
  getEquipmentCoverage,
  getExerciseAnalytics,
  getExerciseContinuity,
  getExerciseHistory,
  getExerciseRotationBlocks,
  getExerciseMuscleContributions,
  getExerciseVariantKey,
  getMovementFamily,
  getMuscleSelectionPriority,
  getMuscleTrainingStatus,
  getExerciseProgress,
  getExercisePrescription,
  getExerciseEffortClass,
  getSimilarExercises,
  getTrackedExerciseIds,
  getWeeklyMuscleLoad,
  getWeeklyMovementFrequency,
  getWeeklyTargets,
  getWorkoutCompositionLimits,
  getWorkoutCompletionInsights,
  getWorkoutSettingsFingerprint,
  getWorkoutExercise,
  trainingStyles,
  isExerciseAllowed,
  isFinalSetBelowTarget,
  isCompatibleWorkout,
  isPreparedWorkoutStale,
  isEssentialExercise,
  isLowerBodyExercise,
  isPrimaryMovement,
  isReturningAfterBreak,
  isWorkoutActive,
  migrateWorkoutToCurrentEngine,
  removeExercise,
  removeWorkoutSet,
  recalibrateTrainingTargets,
  rebuildWorkoutMetadata,
  replaceExercise,
  startWorkout,
  willCompleteExercise,
} from '../src/engine/generator.js';

const bench = exercises.find((exercise) => exercise.name === 'Bench Press');
assert(bench, 'The canonical English Bench Press must exist');
assert.equal(bench.translations.en, 'Bench Press');
assert.equal(catalogExercises.length, exercises.length, 'The runtime bundle must contain only explicitly reviewed exercises');
assert(catalogExercises.every((exercise) => exercise.generationEligible && exercise.pattern), 'Every bundled exercise must have explicit programming metadata');
assert(catalogExercises.every((exercise) => ['high-fatigue-compound', 'stable-compound', 'isolation'].includes(exercise.effortClass)), 'Every bundled exercise must declare its reviewed effort class');
assert(catalogExercises.every((exercise) => typeof exercise.intensifierEligible === 'boolean'), 'Every bundled exercise must declare intensifier eligibility explicitly');
assert(catalogExercises.every((exercise) => ['primary', 'accessory'].includes(exercise.sessionRole)), 'Every bundled exercise must declare its session role explicitly');
assert(catalogExercises.filter((exercise) => exercise.effortClass === 'high-fatigue-compound').every((exercise) => !exercise.intensifierEligible), 'High-fatigue compounds must never be marked eligible for intensifiers');
assert(catalogExercises.filter((exercise) => !['core', 'calves'].includes(exercise.primary)).every((exercise) => getMovementFamily(exercise)), 'Every non-core and non-calf exercise pattern must map explicitly to an adaptive movement family');
const benchGuide = await getExerciseDetails(bench.wgerId, 'en');
assert(benchGuide.description.length > 100, 'The lazy wger guide must expose the English instructions');
assert(benchGuide.image?.startsWith('/exercise-images/'), 'The bundled wger guide must use a local exercise image');
for (const exercise of exercises) {
  const guide = await getExerciseDetails(exercise.guideId || exercise.wgerId, 'en');
  assert(guide?.description?.length >= 100, `Approved exercise ${exercise.name} must ship with a useful offline textual guide`);
  assert(!/fast movement|rapid movement|touches your neck|hands are behind your head/i.test(guide.description), `Approved guide ${exercise.name} must not retain unsafe or low-quality wording`);
  if (guide.image) {
    assert(guide.image.includes('/exercise-images/'), `Approved exercise ${exercise.name} must use a local image when one is available`);
    assert(guide.imageAttribution?.licenseName && guide.imageAttribution?.author, `Bundled image ${exercise.name} must retain separate author and license metadata`);
    const imageBytes = await readFile(new URL(`../public${guide.image}`, import.meta.url));
    assert(imageBytes.length > 0, `Approved exercise ${exercise.name} must reference an image file that actually exists in the PWA`);
  }
}
assert(!String(await readFile(new URL('./curate-exercises.mjs', import.meta.url), 'utf8')).includes('!guide?.image'), 'A missing image must never exclude an otherwise reviewed exercise from the runtime catalog');
const serviceWorkerSource = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
const generatorSource = await readFile(new URL('../src/engine/generator.js', import.meta.url), 'utf8');
const catalogEditorHtml = await readFile(new URL('../tools/catalog-editor/index.html', import.meta.url), 'utf8');
const catalogEditorSource = await readFile(new URL('../tools/catalog-editor/app.js', import.meta.url), 'utf8');
assert(serviceWorkerSource.includes('cache.addAll(images)'), 'The service worker install must fail atomically if any bundled guide image cannot be cached');
assert(!serviceWorkerSource.includes('Promise.allSettled(images'), 'Offline installation must not silently ignore missing guide images');
assert(serviceWorkerSource.includes('__BUILD_VERSION__'), 'The offline cache must use the automatically generated build version');
assert(serviceWorkerSource.includes("cache.delete(request)"), 'The current PWA cache must remove assets no longer present in the build or guide index');
assert(serviceWorkerSource.includes("requestUrl.origin !== self.location.origin"), 'The service worker must never intercept cross-origin WebDAV traffic');
assert(serviceWorkerSource.includes("headers.has('Authorization')"), 'Authenticated responses must never enter the PWA cache');
assert(serviceWorkerSource.includes("addEventListener('notificationclick'"), 'Recovery notifications must reopen the installed PWA when tapped');
assert(appSource.includes('createOscillator()') && appSource.includes('showNotification(title, options)'), 'The recovery timer must provide both an audible double beep and a completion notification');
assert(appSource.includes("exponentialRampToValueAtTime(.68") && appSource.includes('navigator.vibrate?.'), 'The recovery alert must be clearly audible and add haptic feedback where supported');
assert(appSource.includes('function WorkoutComplete') && appSource.includes('Andamento esercizi') && appSource.includes('record personali'), 'Completing a workout must show progress and regression insights instead of operational set counts');
assert(appSource.includes('function UnderperformanceSheet') && appSource.includes('Ero solo stanco') && appSource.includes("onChoose('recalibrate')"), 'A final-set volume shortfall must ask whether to maintain or recalibrate the next prescription');
assert(!appSource.includes('Termina alle') && !appSource.includes('Recupero in corso'), 'The PWA must not fake a persistent notification countdown using an absolute end time');
assert(!appSource.includes('Catalogo essenziale') && !appSource.includes('Mostra tutte le varianti'), 'The removed essential-catalog mode must not remain exposed in settings or replacement UI');
assert(appSource.includes('INDIRIZZO NEXTCLOUD') && !appSource.includes('URL CARTELLA WEBDAV') && !appSource.includes('/public.php/dav/files/'), 'Cloud backup must ask for a normal Nextcloud address instead of exposing technical WebDAV links');
assert(!generatorSource.includes('getRecovery') && !generatorSource.includes('MIN_TRAINING_READINESS') && !generatorSource.includes('recoveryAtGeneration'), 'Muscle recovery estimation must not return as a generator input or gate');
assert(!appSource.includes('Più affaticato') && !appSource.includes('Più fresco') && !appSource.includes('Prontezza'), 'The UI must expose stimulus priorities instead of obsolete recovery controls');
assert(appSource.includes('MUSCOLI PIÙ URGENTI') && !appSource.includes('adaptiveFamilyLabels'), 'Stimulus UI must show anatomical muscles rather than internal movement-family names');
assert(appSource.includes('Più consigliati') && appSource.includes('Stesso muscolo target') && appSource.includes('Stimolano anche'), 'The replacement picker must explain strict, same-target and broader muscle alternatives');
for (const filter of ['language', 'equipment', 'muscle', 'category', 'kind', 'pattern', 'image', 'guide']) {
  assert(catalogEditorHtml.includes(`filter-${filter}`) && catalogEditorSource.includes(`state.filters.${filter}`), `The developer catalog must expose and apply its ${filter} filter`);
}
assert(catalogEditorSource.includes("Object.values(item.translations || {})"), 'Catalog search must include translated exercise names');
assert(catalogEditorSource.includes('name="sessionRole"') && catalogEditorSource.includes("form.get('sessionRole')"), 'The developer catalog must edit the primary/accessory session role explicitly');
assert(!exercises.some((exercise) => exercise.wgerId === 458), 'Rep-based prescriptions must not include a time-based plank');
assert.equal(exercises.filter((exercise) => [659, 805, 1185].includes(exercise.wgerId)).length, 1, 'Near-identical cable triceps duplicates must collapse to one canonical exercise');
assert(!appSource.includes('Push / Pull / Legs') && !appSource.includes('Upper / Lower'), 'The app must expose only adaptive scheduling, without selectable split modes');
assert(appSource.includes('Proposta adattiva') && !appSource.includes("title: 'Spinta'"), 'Workout refresh must offer complete adaptive alternatives instead of targeted muscle splits');

const benchVariantProfile = {
  goal: 'muscle',
  equipment: ['barbell', 'bench'],
  preferences: {},
  exerciseFilters: { essentialCatalog: true },
};
const pressVariantCluster = exercises.filter((exercise) => exercise.pattern === 'knee-flexion');
assert(pressVariantCluster.some((exercise) => exercise.executionVariant === 'lying') && pressVariantCluster.some((exercise) => exercise.executionVariant === 'seated'), 'The approved catalog must retain lying and seated leg curls as distinct variants');
assert.equal(pressVariantCluster.filter((exercise) => isEssentialExercise(exercise, { ...benchVariantProfile, equipment: ['machines'] })).length, pressVariantCluster.length, 'The removed essential-catalog option must never hide reviewed variants');

const baseSet = { targetReps: 8, targetWeight: 60, targetRir: 2, weight: 60, done: true };
const preparedWorkout = { id: 'prepared', createdAt: Date.now(), exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, done: false }] }] };
assert.equal(isWorkoutActive(preparedWorkout), false, 'A generated but unopened workout must remain only prepared');
assert.equal(startWorkout({ id: 'empty', exercises: [] }), null, 'An empty workout must never be activated');
const activeWorkoutState = startWorkout(preparedWorkout, 123456);
assert.equal(activeWorkoutState.startedAt, 123456, 'Starting a workout must persist its start timestamp');
assert.equal(isWorkoutActive(activeWorkoutState), true, 'A started and unfinished workout must be recognized as active after reload');
assert.equal(isWorkoutActive({ ...activeWorkoutState, completedAt: 123999 }), false, 'A completed workout must no longer lock the app in training mode');
assert.equal(startWorkout({ ...activeWorkoutState, completedAt: 123999 }), null, 'A completed workout must never be reopened into an invalid view state');
assert.equal(willCompleteExercise([{ done: false }, { done: false }, { done: false }], 0), false, 'The first set must not trigger the RIR prompt');
assert.equal(willCompleteExercise([{ done: true }, { done: true }, { done: false }], 2), true, 'The final completed set must trigger one RIR prompt');
const finalSetTargetCheck = { sets: [
  { done: true, weight: 60, targetWeight: 60, reps: 8, targetReps: 8 },
  { done: false, weight: 60, targetWeight: 60, reps: 7, targetReps: 8 },
] };
assert.equal(isFinalSetBelowTarget(finalSetTargetCheck, 1, { done: true }), false, 'A small total-volume shortfall must not request recalibration');
for (const weight of [0, 60]) {
  for (const [reps, expected] of [[10, false], [9, false], [8, true]]) {
    assert.equal(isFinalSetBelowTarget({ sets: [{
      done: false, weight, targetWeight: weight, targetReps: 10, reps,
    }] }, 0, { done: true }), expected, 'Only deficits greater than 10% should request recalibration, including bodyweight');
  }
}
assert.equal(isFinalSetBelowTarget({ ...finalSetTargetCheck, sets: finalSetTargetCheck.sets.map((set, index) => index ? { ...set, weight: 55, reps: 9 } : set) }, 1, { done: true }), false, 'Sufficient total volume must not trigger the recalibration prompt');
assert.equal(isFinalSetBelowTarget({ sets: [
  { ...baseSet, reps: 9, rir: 0 },
  { ...baseSet, reps: 7, rir: 0, done: false },
] }, 1, { done: true }), false, 'Compensated reps and lower RIR must not prompt when total volume meets the target');
assert.equal(isFinalSetBelowTarget({ sets: [
  { ...baseSet, targetWeight: 0, weight: 0, reps: 9 },
  { ...baseSet, targetWeight: 0, weight: 0, reps: 7, done: false },
] }, 1, { done: true }), false, 'Bodyweight volume must use total repetitions');
assert.equal(isFinalSetBelowTarget(finalSetTargetCheck, 0, { done: true }), false, 'Only the actual final set may trigger the shortfall decision');
const hardHistory = [{
  id: 'hard-session',
  completedAt: Date.now() - 36e5,
  exercises: [{
    exerciseId: bench.id,
    sets: [
      { ...baseSet, reps: 8, rir: 2 },
      { ...baseSet, reps: 15, rir: 0 },
    ],
  }],
}];

assert(estimateOneRepMax(60, 15, 0) > estimateOneRepMax(60, 8, 2), 'Extra reps at failure must raise e1RM');
assert(getExerciseProgress(hardHistory, bench.id).latestE1rm > 80, 'History must use actual reps and RIR');
const benchHistory = getExerciseHistory(hardHistory, bench.id);
assert.equal(benchHistory.sessionCount, 1, 'Exercise history must count completed sessions');
assert.equal(benchHistory.totalSets, 2, 'Exercise history must expose the completed sets');
assert(benchHistory.bestE1rm > 80, 'Exercise history must expose the best estimated 1RM');
assert(getWeeklyMuscleLoad(hardHistory).volume.chest > 2, 'Extra repetitions at failure must increase productive stimulus credit within the safety cap');
assert(getWeeklyMuscleLoad(hardHistory).volume.shoulders > 1, 'Indirect work must inherit fractional credit from actual repetition performance');
assert(getWeeklyMuscleLoad(hardHistory).frequency.shoulders > .99, 'Enough accumulated indirect work must count as an exposure without a weekly cliff');
assert.deepEqual(
  getExerciseMuscleContributions(bench),
  { chest: 1, shoulders: 0.5, triceps: 0.5 },
  'A bench set must credit every major trained muscle without treating them as equal direct sets',
);

const squat = exercises.find((exercise) => exercise.pattern === 'squat' && exercise.primary === 'quads');
assert(squat, 'A squat pattern must exist for contribution checks');
assert.equal(getExerciseMuscleContributions(squat).glutes, 0.5, 'Squats must credit meaningful glute stimulus');
assert.equal(getExerciseMuscleContributions(squat).hamstrings, undefined, 'Squats must not invent meaningful hamstring hypertrophy credit');

const oneSetHistory = structuredClone(hardHistory);
oneSetHistory[0].exercises[0].sets = oneSetHistory[0].exercises[0].sets.slice(0, 1);
assert.equal(getWeeklyMuscleLoad(oneSetHistory).volume.shoulders, 0.5, 'A single indirect set must retain fractional volume');
assert.equal(getWeeklyMuscleLoad(oneSetHistory).frequency.shoulders, 0, 'A token half-set must not inflate weekly frequency');
assert(getWeeklyMovementFrequency(oneSetHistory).push > .99, 'A completed push movement must count as one structural exposure');
const tokenMovementHistory = [{ completedAt: Date.now() - 1000, exercises: [{ exerciseId: bench.id, exerciseSnapshot: bench, sets: [{ ...baseSet, targetReps: 12, reps: 1, rir: 10 }] }] }];
assert.equal(getWeeklyMovementFrequency(tokenMovementHistory).push, 0, 'A token set must not count as a productive structural exposure');
const targetEffortSet = [{ completedAt: Date.now() - 1000, exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, reps: 8, rir: 2 }] }] }];
const failureEffortSet = [{ completedAt: Date.now() - 1000, exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, reps: 8, rir: 0 }] }] }];
assert.equal(getWeeklyMuscleLoad(failureEffortSet).volume.chest, getWeeklyMuscleLoad(targetEffortSet).volume.chest, 'Going closer to failure must raise fatigue without subtracting productive stimulus');
const stoppedAtThreeRir = [{ completedAt: Date.now() - 1000, exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, targetRir: 0, reps: 8, rir: 3 }] }] }];
assert(getWeeklyMuscleLoad(stoppedAtThreeRir).volume.chest < getWeeklyMuscleLoad(failureEffortSet).volume.chest, 'Stopping at RIR 3 when RIR 0 was prescribed must reduce the credited adaptive dose');

const futureHistory = [{
  completedAt: Date.now() + 30 * 864e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 5 }, () => ({ ...baseSet, reps: 12, rir: 0 })) }],
}];
assert.equal(getWeeklyMuscleLoad(futureHistory).volume.chest, 0, 'Future-dated workouts must never count toward current stimulus');
assert.equal(getWeeklyMovementFrequency(futureHistory).push, 0, 'Future-dated workouts must never count toward current frequency');
const zeroRepHistory = [{ completedAt: Date.now() - 1000, exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, reps: 0, done: true }] }] }];
const zeroRepStatus = getMuscleTrainingStatus({ goal: 'muscle', split: 'adaptive' }, zeroRepHistory);
assert.equal(zeroRepStatus.chest.lastStimulatedAt, null, 'Zero repetitions must not update muscle recency');
assert.equal(zeroRepStatus.chest.doseStimulus, 0, 'Zero repetitions must not create training-dose memory');

assert(
  getMuscleSelectionPriority('quads', { priority: 60 }) > getMuscleSelectionPriority('biceps', { priority: 60 }),
  'Large muscle groups must win ties when adaptive need is equal',
);
assert(
  getMuscleSelectionPriority('glutes', { priority: 90 }) > getMuscleSelectionPriority('quads', { priority: 10 }),
  'A genuinely undertrained smaller-priority muscle must outrank a large muscle that is already covered',
);

const statusNow = Date.now();
const row = exercises.find((exercise) => exercise.wgerId === 1463);
assert(row, 'A canonical row must exist for muscle-priority checks');
const stimulusHistory = [
  {
    id: 'old-pull-stimulus',
    completedAt: statusNow - 6 * 864e5,
    exercises: [{ exerciseId: row.id, sets: Array.from({ length: 2 }, () => ({ ...baseSet, reps: 8, done: true, rir: 2 })) }],
  },
  {
    id: 'recent-push-stimulus',
    completedAt: statusNow - 12 * 36e5,
    exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 3 }, () => ({ ...baseSet, reps: 8, done: true, rir: 2 })) }],
  },
];
const muscleStatus = getMuscleTrainingStatus({ goal: 'muscle', level: 'intermediate', split: 'adaptive' }, stimulusHistory, statusNow);
assert.equal(muscleStatus.back.cycleStimulus, muscleStatus.back.doseStimulus, 'Legacy cycle metadata must mirror the single stimulus window');
assert(muscleStatus.chest.doseStimulus > muscleStatus.shoulders.doseStimulus, 'Direct work must retain more stimulus than fractional secondary work');
assert(muscleStatus.back.doseStimulus > 0, 'Older work must remain in the decaying stimulus memory');
assert(muscleStatus.back.priority > muscleStatus.chest.priority, 'An older under-target muscle must outrank a recently trained muscle');
const expiredStatus = getMuscleTrainingStatus({ goal: 'muscle', level: 'intermediate', split: 'adaptive' }, [{ ...stimulusHistory[0], completedAt: statusNow - 8 * 864e5 }], statusNow);
assert(expiredStatus.back.doseStimulus > 0, 'Eight-day-old work must decay instead of disappearing at a recovery boundary');
assert.equal(expiredStatus.back.cycleStartedAt, statusNow - 8 * 864e5, 'The stimulus window must retain the real oldest contributing event');
const fadedHistory = [{ ...stimulusHistory[0], completedAt: statusNow - 8 * 864e5 }];
assert(getWeeklyMuscleLoad(fadedHistory, statusNow).volume.back > 0, 'Historical analytics may retain smoothly decayed work after the active recovery cycle closes');
assert(getWeeklyMovementFrequency(fadedHistory, statusNow).pull > 0, 'Movement recency must decay smoothly instead of crossing a seven-day cliff');

const completedQualityCycle = [{
  id: 'completed-quality-cycle',
  completedAt: statusNow - 8 * 864e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 7 }, () => ({ ...baseSet, reps: 8, rir: 2 })) }],
}];
assert.equal(
  getMuscleTrainingStatus({ goal: 'muscle', level: 'advanced', split: 'adaptive' }, completedQualityCycle, statusNow).chest.targetStimulus,
  8,
  'Completing one volume window alone must not auto-ratchet the next target without performance evidence',
);

const completedPoorCycle = structuredClone(completedQualityCycle);
completedPoorCycle[0].exercises[0].sets = Array.from({ length: 6 }, () => ({ ...baseSet, reps: 4, rir: 0 }));
assert.equal(
  getMuscleTrainingStatus({ goal: 'muscle', level: 'advanced', split: 'adaptive' }, completedPoorCycle, statusNow).chest.targetStimulus,
  8,
  'One poor window alone must not overreactively lower the next muscle target',
);

const lastSetRirHistory = [{
  id: 'last-set-rir',
  completedAt: Date.now() - 36e5,
  exercises: [{
    exerciseId: bench.id,
    sets: [
      { ...baseSet, reps: 20, rir: null },
      { ...baseSet, reps: 8, rir: 2 },
    ],
  }],
}];
assert.equal(
  Math.round(getExerciseProgress(lastSetRirHistory, bench.id).latestE1rm),
  Math.round((estimateOneRepMax(60, 20, 2) + estimateOneRepMax(60, 8, 2)) / 2),
  'A total-volume surplus without final-set overperformance must update the exercise maximum from the complete session',
);

const preferences = Object.fromEntries(exercises.map((exercise) => [exercise.id, 'exclude']));
delete preferences[bench.id];
const profile = {
  goal: 'muscle',
  level: 'intermediate',
  equipment: ['barbell', 'bench', 'rack'],
  duration: 25,
  split: 'full',
  exerciseLanguage: 'en',
  loadInventory: { barbell: [60] },
  exerciseLoadInventory: {},
  preferences,
};
const stableCompound = exercises.find((exercise) => exercise.effortClass === 'stable-compound');
const isolation = exercises.find((exercise) => exercise.effortClass === 'isolation');
assert(stableCompound && isolation, 'The reviewed catalog must expose every effort class used by the style engine');
assert.equal(getExerciseEffortClass(bench), 'high-fatigue-compound', 'Bench Press must use the reviewed high-fatigue classification');
assert.deepEqual(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, bench).targetRirs, [1, 0], 'The intense style must use two hard sets on high-fatigue compounds');
assert.equal(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, bench).rest, 150, 'High-fatigue compounds must receive a practical rest interval in the intense style');
assert.deepEqual(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, stableCompound).targetRirs, [1, 0], 'Stable compounds must retain the two-set intense prescription');
assert.equal(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, stableCompound).rest, 120, 'Stable compounds may use less recovery than high-fatigue compounds');
assert.deepEqual(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, isolation).targetRirs, [2, 1, 0], 'Intense accessories must approach failure progressively across their three sets');
assert.equal(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, isolation).rest, 75, 'Hard isolation work must use a compact but usable recovery interval');
assert.deepEqual(getExercisePrescription({ ...profile, trainingStyle: 'balanced' }, bench).targetRirs, [2, 2, 1], 'The balanced style must distribute effort across three compound sets');
assert.deepEqual(getExercisePrescription({ ...profile, trainingStyle: 'volume' }, isolation).targetRirs, [2, 2, 1, 1], 'The volume style must keep four controlled isolation sets available');
assert.deepEqual(getExercisePrescription({ ...profile, goal: 'strength', trainingStyle: 'intense' }, bench).targetRirs, [2, 1], 'Strength training must keep high-fatigue compounds one RIR farther from failure');
assert.equal(getExercisePrescription({ ...profile, goal: 'strength', trainingStyle: 'intense' }, bench).rest, 180, 'Strength training must extend high-fatigue compound recovery');
assert.equal(Object.keys(trainingStyles).length, 3, 'The UI and engine must share exactly the three supported training styles');
assert.equal(getExercisePrescription({ ...profile, trainingStyle: 'intense' }, squat).maxReps, 12, 'Lower-body compounds must keep the goal repetition range even in the intense style');
assert.equal(getExercisePrescription({ ...profile, trainingStyle: 'balanced' }, squat).maxReps, 12, 'Lower-body work not prescribed at failure must keep its normal repetition range');
assert.equal(getExercisePrescription({ ...profile, trainingStyle: 'intense', exerciseOverrides: { [squat.id]: { maxReps: 10 } } }, squat).maxReps, 10, 'An explicit per-exercise repetition cap must remain authoritative');

const rirSurplusNow = Date.now();
const rirSurplusHistory = [{
  id: 'rir-surplus', completedAt: rirSurplusNow - 4 * 864e5,
  exercises: [{ exerciseId: bench.id, sets: [
    { ...baseSet, targetReps: 8, reps: 8, targetRir: 1, rir: null },
    { ...baseSet, targetReps: 8, reps: 8, targetRir: 0, rir: 3 },
  ] }],
}];
const rirSurplusWorkout = generateWorkout({ ...profile, trainingStyle: 'intense' }, rirSurplusHistory, { targets: ['chest'], duration: 25, now: rirSurplusNow });
assert.deepEqual(rirSurplusWorkout.exercises[0].sets.map((set) => set.targetReps), [9, 9], 'Finishing above the target RIR must advance by one repetition level instead of jumping to the estimated maximum');
assert(rirSurplusWorkout.exercises[0].estimatedOneRepMax > estimateOneRepMax(60, 8, 0), 'Extra final-set RIR must raise the stored exercise maximum');

const timedTwoSetBench = {
  rest: 150,
  sets: [
    { targetReps: 8, targetRir: 1 },
    { targetReps: 8, targetRir: 0 },
  ],
};
const timedThreeSetBench = {
  rest: 150,
  sets: [
    { targetReps: 8, targetRir: 2 },
    { targetReps: 8, targetRir: 2 },
    { targetReps: 8, targetRir: 1 },
  ],
};
assert(estimatePrescriptionMinutes(bench, timedThreeSetBench) > estimatePrescriptionMinutes(bench, timedTwoSetBench), 'Adding a work set and its recovery must increase the workout estimate');
assert(estimatePrescriptionMinutes(bench, timedTwoSetBench) > estimatePrescriptionMinutes(isolation, timedTwoSetBench), 'A high-fatigue compound must budget more setup and execution time than an isolation exercise with the same sets');
const activeLegacyBench = {
  id: 'legacy-bench', startedAt: Date.now() - 1000,
  exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, done: true }] }],
};
assert.equal(isCompatibleWorkout(activeLegacyBench, { ...profile, equipment: ['barbell', 'bench'] }), true, 'An active known workout must survive stricter equipment rules introduced by an engine update');
assert.equal(isCompatibleWorkout({ ...activeLegacyBench, startedAt: null, exercises: [{ ...activeLegacyBench.exercises[0], sets: [{ ...baseSet, done: false }] }] }, { ...profile, equipment: ['barbell', 'bench'] }), false, 'An unopened incompatible workout may be regenerated safely');
assert.equal(isCompatibleWorkout({ ...activeLegacyBench, completedAt: Date.now() }), false, 'A completed workout must never be accepted as the current session');
assert.equal(isCompatibleWorkout({ ...activeLegacyBench, exercises: [{ exerciseId: bench.id, sets: [null] }] }, profile), false, 'A malformed current set must be rejected before it can crash the workout view');
const removedCatalogExercise = { id: 'removed-catalog-id', startedAt: Date.now() - 1000, exercises: [{ exerciseId: 'removed-id', sets: [{ ...baseSet, done: false }] }] };
assert.equal(isCompatibleWorkout(removedCatalogExercise, profile), true, 'An active workout must survive even if a catalog revision removed its exercise');
assert.equal(getWorkoutExercise(removedCatalogExercise.exercises[0]).legacy, true, 'A removed exercise must have a safe legacy display fallback');

const backupState = {
  profile: { ...profile, rotationWeeks: 12, cloud: { webDavUrl: 'https://cloud.example.test/remote.php/dav/files/user/Easyfit', webDavUsername: 'user', webDavPassword: 'app-password', autoSync: true } },
  history: hardHistory,
  workout: null,
};
const serializedBackup = serializeBackup(backupState);
const parsedBackup = parseBackup(serializedBackup);
assert.equal(parsedBackup.profile.rotationWeeks, 12, 'Backup round-trip must preserve rotation duration');
assert.equal(parsedBackup.profile.cloud.webDavUrl, backupState.profile.cloud.webDavUrl, 'Backup round-trip must preserve the WebDAV URL');
assert.equal(parsedBackup.profile.cloud.webDavUsername, 'user', 'Backup round-trip must preserve the WebDAV username');
assert.equal(parsedBackup.profile.cloud.webDavPassword, undefined, 'Backup serialization must strip cloud password fields');
assert.deepEqual(parsedBackup.history[0].exercises, hardHistory[0].exercises, 'Backup round-trip must preserve completed exercises and sets');
assert.equal(parsedBackup.history[0].completedAt, hardHistory[0].completedAt, 'Backup round-trip must preserve workout dates');
assert.equal(parsedBackup.workout, null, 'Backup round-trip must preserve an empty active workout');
const timedBackup = parseBackup(serializeBackup({
  profile,
  history: [{ ...hardHistory[0], sessionDurationSeconds: 1842, pausedDurationMs: 12_000 }],
  workout: null,
}));
assert.equal(timedBackup.history[0].sessionDurationSeconds, 1842, 'Backup round-trip must preserve measured session duration');
assert.equal(timedBackup.history[0].pausedDurationMs, 12_000, 'Backup round-trip must preserve excluded pause time');
const completedCurrentBackup = parseBackup(serializeBackup({
  ...backupState,
  workout: { ...hardHistory[0], id: 'completed-current', startedAt: hardHistory[0].completedAt - 1000 },
}));
assert.equal(completedCurrentBackup.workout, null, 'A completed current workout must be archived instead of being restored as active');
assert(completedCurrentBackup.history.some((item) => item.id === 'completed-current'), 'A completed current workout must not be lost while being archived');
assert(!serializedBackup.includes('app-password'), 'Serialized backups must never invent or include a cloud password');
assert.throws(() => parseBackup('{broken'), /JSON valido/, 'Malformed JSON must be rejected');
assert.throws(() => parseBackup(JSON.stringify({ format: 'another-app', schemaVersion: 1 })), /backup Easyfit/, 'Foreign backup formats must be rejected');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 99, payload: {} })), /versione più recente/, 'Future schemas must not be imported silently');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: {}, history: [42], workout: null } })), /workout non validi/, 'Malformed history records must be rejected');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: {}, history: [{ completedAt: 1, exercises: [{ exerciseId: 'bad', sets: [{ done: true, reps: 10000 }] }] }], workout: null } })), /workout non validi/, 'Out-of-range set values must be rejected before entering the engine');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: {}, history: [], workout: { exercises: [] } } })), /workout in corso non è valido/, 'An empty active workout must never be restorable');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: { duration: -999 }, history: [], workout: null } })), /25 e 75/, 'An imported profile must reject settings that could poison generation');
assert.throws(() => parseBackup(serializeBackup({ ...backupState, profile: { ...profile, rotationWeeks: 0 } })), /durata dei blocchi/, 'An imported profile must reject invalid rotation durations');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: { equipment: ['teleporter'] }, history: [], workout: null } })), /attrezzatura/, 'Unknown equipment identifiers must not enter generation through an imported backup');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: { exerciseLanguage: 'de' }, history: [], workout: null } })), /lingua/, 'Unsupported exercise languages must be rejected during import');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: [], history: [], workout: null } })), /profilo valido/, 'An array must never pass profile object validation');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: { trainingStyle: 'reckless' }, history: [], workout: null } })), /stile di allenamento/, 'Unknown training styles must never enter the engine through backup import');
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile: {}, history: [{ id: 'bad-time', completedAt: -1, exercises: [{ exerciseId: bench.id, sets: [{ done: true, reps: 8 }] }] }], workout: null } })), /workout non validi/, 'Nonpositive workout timestamps must be rejected during import');
const normalizedProfileBackup = parseBackup(JSON.stringify({
  format: 'easyfit-backup',
  schemaVersion: 1,
  payload: {
    profile: { duration: '45', targetRir: '2', equipment: ['bodyweight', 'bodyweight'], setCaps: { compound: '3' }, loadInventory: { dumbbells: ['7.5'] }, exerciseLanguage: 'en' },
    history: [{ id: 'legacy-numeric-strings', completedAt: '1000', exercises: [{ exerciseId: bench.id, sets: [{ done: true, reps: '8', weight: '60', rir: '2', targetReps: '8' }] }] }],
    workout: null,
  },
}));
assert.equal(normalizedProfileBackup.profile.duration, 45, 'Legacy numeric profile values must be normalized once during import');
assert.equal(normalizedProfileBackup.profile.targetRir, 2, 'Imported target RIR must have one stable numeric representation');
assert.deepEqual(normalizedProfileBackup.profile.equipment, ['bodyweight'], 'Imported equipment must be normalized without duplicate identifiers');
assert.equal(normalizedProfileBackup.profile.setCaps.compound, 3, 'Imported set caps must be normalized to numbers');
assert.deepEqual(normalizedProfileBackup.profile.loadInventory.dumbbells, [7.5], 'Imported load inventories must contain numbers rather than numeric strings');
assert.equal(normalizedProfileBackup.history[0].completedAt, 1000, 'Imported workout timestamps must be normalized to numbers');
assert.deepEqual(
  { reps: normalizedProfileBackup.history[0].exercises[0].sets[0].reps, weight: normalizedProfileBackup.history[0].exercises[0].sets[0].weight, rir: normalizedProfileBackup.history[0].exercises[0].sets[0].rir },
  { reps: 8, weight: 60, rir: 2 },
  'Imported set performance must be normalized before it reaches history and progression',
);
const duplicatedHistoryBackup = parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile, history: [hardHistory[0], hardHistory[0]], workout: null } }));
assert.equal(duplicatedHistoryBackup.history.length, 1, 'Exact duplicate workouts must be removed during backup import instead of doubling training dose');
const conflictingDuplicate = structuredClone(hardHistory[0]);
conflictingDuplicate.exercises[0].sets[0].reps = 7;
assert.throws(() => parseBackup(JSON.stringify({ format: 'easyfit-backup', schemaVersion: 1, payload: { profile, history: [hardHistory[0], conflictingDuplicate], workout: null } })), /stesso identificatore/, 'Different workouts sharing an ID must be rejected instead of silently losing one record');
assert.equal(
  buildWebDavFileUrl('https://cloud.example.test', 'user'),
  `https://cloud.example.test/remote.php/dav/files/user/Easyfit/${BACKUP_FILENAME}`,
  'A normal Nextcloud address must be expanded to the private Easyfit WebDAV file',
);
assert.equal(buildWebDavFolderUrl('https://cloud.example.test/index.php/apps/files/files?dir=/Documents', 'user name'), 'https://cloud.example.test/remote.php/dav/files/user%20name/Easyfit', 'A regular Files-app URL must be reduced to the Nextcloud installation automatically');
assert.equal(normalizeNextcloudBaseUrl('https://cloud.example.test/nextcloud/remote.php/dav/files/user/Easyfit'), 'https://cloud.example.test/nextcloud', 'A legacy technical WebDAV URL must migrate back to its normal Nextcloud base address');

const uploadRequests = [];
await uploadWebDavBackup({
  cloudUrl: 'https://cloud.example.test',
  username: 'user',
  password: 'app-password',
  serialized: serializedBackup,
  fetcher: async (url, options) => {
    uploadRequests.push({ url, options });
    return { ok: true, status: 201 };
  },
});
const [folderRequest, uploadRequest] = uploadRequests;
assert.equal(folderRequest.options.method, 'MKCOL', 'Upload must create the fixed Easyfit folder automatically');
assert.equal(folderRequest.url, 'https://cloud.example.test/remote.php/dav/files/user/Easyfit');
assert.equal(uploadRequest.options.method, 'PUT', 'Nextcloud upload must use WebDAV PUT');
assert.equal(uploadRequest.url, `https://cloud.example.test/remote.php/dav/files/user/Easyfit/${BACKUP_FILENAME}`);
assert.equal(uploadRequest.options.body, serializedBackup, 'Nextcloud upload must send the serialized backup unchanged');
assert(uploadRequest.options.headers.Authorization.startsWith('Basic '), 'Authenticated WebDAV must send Basic authorization');
assert.equal(uploadRequest.options.headers['X-Requested-With'], 'XMLHttpRequest', 'Writable public shares require the XMLHttpRequest header');
let existingFolderCalls = 0;
await assert.doesNotReject(() => uploadWebDavBackup({
  cloudUrl: 'https://cloud.example.test',
  username: 'user',
  password: 'app-password',
  serialized: serializedBackup,
  fetcher: async () => (++existingFolderCalls === 1
    ? { ok: false, status: 405 }
    : { ok: true, status: 204 }),
}), 'An already existing Easyfit folder must not make subsequent uploads fail');
assert.equal(existingFolderCalls, 2, 'An existing folder must still be followed by the backup PUT');

let downloadMethod;
const downloadedBackup = await downloadWebDavBackup({
  cloudUrl: 'https://cloud.example.test',
  username: 'user',
  password: 'app-password',
  fetcher: async (_url, options) => {
    downloadMethod = options.method;
    return { ok: true, status: 200, text: async () => serializedBackup };
  },
});
assert.equal(downloadMethod, 'GET', 'Nextcloud restore must use WebDAV GET');
assert.deepEqual(parseBackup(downloadedBackup).history[0].exercises, hardHistory[0].exercises, 'A cloud download must remain a valid Easyfit backup');
await assert.rejects(() => downloadWebDavBackup({
  cloudUrl: 'https://cloud.example.test',
  username: 'user',
  fetcher: async () => ({ ok: true, status: 200, headers: { get: () => String(MAX_BACKUP_BYTES + 1) }, text: async () => '' }),
}), /troppo grande/, 'A cloud backup must be size-limited before it is loaded into memory');

assert.equal(parseBackup(serializedBackup).profile.cloud.autoSync, undefined, 'Backups must not retain the retired automatic-sync setting');

assert.deepEqual(getWeeklyTargets(profile), { sets: 8, frequency: 2 }, 'Adaptive hypertrophy must start from a moderate dose and aim for two exposures');
assert.equal(getWeeklyTargets({ ...profile, level: 'beginner' }).sets, 8, 'A declared level alone must not arbitrarily change muscle volume');
assert.equal(getWeeklyTargets({ ...profile, level: 'advanced' }).sets, 8, 'Advanced users must earn added volume from completed data instead of receiving 12 sets by default');
const constrainedCadenceNow = Date.now();
const constrainedCadenceHistory = Array.from({ length: 6 }, (_, index) => ({
  id: `constrained-cadence-${index}`,
  completedAt: constrainedCadenceNow - (18 - index * 3) * 864e5,
  exercises: [{
    exerciseId: index % 2 === 0 ? squat.id : bench.id,
    sets: Array.from({ length: 3 }, () => ({ ...baseSet, reps: 8, rir: 2 })),
  }],
}));
const constrainedCadenceStatus = getMuscleTrainingStatus({ ...profile, preferences: {} }, constrainedCadenceHistory, constrainedCadenceNow);
assert.equal(constrainedCadenceStatus.quads.desiredStimulusTarget, 8, 'Cadence constraints must not rewrite the adaptive physiological target');
assert(constrainedCadenceStatus.quads.targetStimulus < constrainedCadenceStatus.quads.desiredStimulusTarget, 'A one-lower limit must expose a reachable operational target at a sparse observed cadence');
assert.equal(constrainedCadenceStatus.quads.targetStimulus, 2.5, 'A 25-minute workout must use the actual two-set lower-body capacity in its operational target');
assert.equal(constrainedCadenceStatus.quads.capacityAdjusted, true, 'Capacity-adjusted targets must be explicit rather than silently changing the displayed dose');
assert.equal(constrainedCadenceStatus.chest.targetStimulus, 2.5, 'Operational capacity must also cover upper-body muscles when cadence and session duration make the desired dose unreachable');
assert.equal(constrainedCadenceStatus.chest.capacityAdjusted, true, 'Capacity adjustment must apply consistently instead of being a lower-body-only exception');
const reviewedEquipment = [...new Set(exercises.flatMap((exercise) => exercise.equipment))];
const oneSetLowerOverrides = Object.fromEntries(exercises
  .filter((exercise) => isLowerBodyExercise(exercise) && getExerciseMuscleContributions(exercise).quads > 0)
  .map((exercise) => [exercise.id, { maxSets: 1 }]));
const overriddenCadenceStatus = getMuscleTrainingStatus({
  ...profile,
  duration: 45,
  equipment: reviewedEquipment,
  preferences: {},
  exerciseOverrides: oneSetLowerOverrides,
}, constrainedCadenceHistory, constrainedCadenceNow);
assert.equal(overriddenCadenceStatus.quads.targetStimulus, 2.5, 'One-set overrides must account for both a lower primary and a compatible isolation');
const beginnerCadenceStatus = getMuscleTrainingStatus({
  ...profile,
  level: 'beginner',
  duration: 45,
  equipment: reviewedEquipment,
  preferences: {},
}, constrainedCadenceHistory, constrainedCadenceNow);
assert.equal(beginnerCadenceStatus.quads.targetStimulus, 4.5, 'Beginner operational capacity must cap each primary and isolation at two sets');
const decayedDoseNow = Date.now();
const decayedDoseHistory = [{
  id: 'decayed-dose',
  completedAt: decayedDoseNow - 7 * 864e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 12 }, () => ({ ...baseSet, reps: 8, rir: 2 })) }],
}];
const decayedDoseWorkout = generateWorkout(profile, decayedDoseHistory, { targets: ['chest'], duration: 25, now: decayedDoseNow });
assert.equal(decayedDoseWorkout.engine.cycleStimulusBeforeWorkout.chest, decayedDoseWorkout.engine.doseStimulusBeforeWorkout.chest, 'Legacy cycle metadata must mirror the unified stimulus window');
assert(decayedDoseWorkout.engine.doseStimulusBeforeWorkout.chest > 0, 'The decaying training dose must retain seven-day-old work');
assert.equal(decayedDoseWorkout.exercises[0].sets.length, 2, 'Set prescription must fill the decayed dose gap instead of treating an older stimulus as absent');
const recalibrated = generateWorkout(profile, hardHistory, { targets: ['chest'], duration: 25 });
assert.equal(recalibrated.exercises[0].exerciseId, bench.id);
assert.equal(recalibrated.exercises[0].sets[0].weight, 60, 'One exceptional set must not raise load when every work set has not reached the top');
assert.equal(recalibrated.exercises[0].sets[0].reps, 8, 'Extra repetitions taken below prescribed RIR must hold the target');

const focusProfile = {
  ...profile,
  equipment: ['bodyweight', 'dumbbells', 'bench'],
  preferences: {},
  focusEnabled: true,
  focusExerciseIds: [],
};

assert(!catalogExercises.some((exercise) => /snatch|clean|jerk|thruster|burpee|glute bridge single-arm press/i.test(exercise.name)), 'Hybrid and powerlifting movements must not ship in the runtime catalog');
assert.deepEqual(
  [...new Set(exercises.filter((exercise) => exercise.pattern === 'chest-isolation').flatMap((exercise) => exercise.equipment))].sort(),
  ['bench', 'cables', 'dumbbells', 'machines'],
  'The reviewed catalog must provide canonical chest isolation for the supported loaded setups',
);

const bodyweightPush = exercises.find((exercise) => exercise.loadType === 'bodyweight' && exercise.primary === 'chest' && exercise.pattern === 'horizontal-push');
assert(bodyweightPush, 'A bodyweight horizontal push must exist');
const loadedAlternativeProfile = {
  ...focusProfile,
  equipment: ['bodyweight', 'barbell', 'bench', 'rack'],
  loadInventory: { ...(focusProfile.loadInventory || {}), barbell: [20, 40, 60] },
  exerciseFilters: { preferLoadedVariants: true, excludeDirectCore: false, excludeCalves: false },
};
assert.equal(isExerciseAllowed(bench, { ...profile, equipment: ['barbell', 'bench'] }), false, 'Bench press must require actual rack supports, not only a loose bar and bench');
assert.equal(isExerciseAllowed(bodyweightPush, loadedAlternativeProfile), false, 'A bodyweight movement must be removable when a loaded equivalent is available');
assert.equal(isExerciseAllowed(bodyweightPush, { ...loadedAlternativeProfile, loadInventory: { barbell: [] } }), false, 'Compatible loaded equipment must suppress the duplicate bodyweight variant even before its first load calibration');
assert.equal(getEquipmentCoverage({ ...focusProfile, equipment: ['bodyweight'], exerciseFilters: { preferLoadedVariants: false } }).pull, false, 'Onboarding coverage must detect a bodyweight setup with no pulling movement');
const bodyweightCoverage = getEquipmentCoverage({ ...focusProfile, equipment: ['bodyweight'], exerciseFilters: { preferLoadedVariants: false } });
assert.equal(bodyweightCoverage.hip, true, 'A bodyweight-only setup must retain a real hip-extension option');
const gluteBridge = exercises.find((exercise) => exercise.wgerId === 265);
const boxSquat = exercises.find((exercise) => exercise.wgerId === 977);
const abWheel = exercises.find((exercise) => exercise.wgerId === 1573);
const bulgarianSquat = exercises.find((exercise) => exercise.wgerId === 1706);
const barbellShoulderPress = exercises.find((exercise) => exercise.wgerId === 566);
assert(gluteBridge && isExerciseAllowed(gluteBridge, { ...focusProfile, equipment: ['bodyweight'] }), 'Glute Bridge must be a reviewed bodyweight hip-extension exercise');
assert.equal(boxSquat, undefined, 'Box Squat must remain outside the approved catalog');
for (const id of [977, 397, 1948]) assert(!exercises.some((exercise) => exercise.wgerId === id), 'Box-squat variants must stay excluded');
const freeSquat = exercises.find((exercise) => exercise.wgerId === 1312);
assert(freeSquat && isExerciseAllowed(freeSquat, { ...focusProfile, equipment: ['bodyweight'] }), 'Removing box squats must retain an ordinary bodyweight squat');
assert.equal(isExerciseAllowed(abWheel, { ...focusProfile, equipment: ['bodyweight'] }), false, 'Ab Wheel must not be prescribed unless the wheel is declared');
assert.equal(isExerciseAllowed(abWheel, { ...focusProfile, equipment: ['bodyweight', 'abwheel'] }), true, 'Declaring an ab wheel must enable the corresponding exercise');
assert.equal(bulgarianSquat.pattern, 'single-leg', 'Bulgarian Squat must be classified as a unilateral movement');
assert(bulgarianSquat.equipment.includes('bench'), 'Bulgarian Squat must require the support used by its execution');
assert.equal(isExerciseAllowed(barbellShoulderPress, { ...focusProfile, equipment: ['barbell'] }), false, 'Barbell Shoulder Press must not be prescribed without rack supports');
const gluteGuide = await getExerciseDetails(gluteBridge.wgerId, 'en');
assert.equal(gluteGuide.image, '/exercise-images/265.webp', 'The bodyweight Glute Bridge guide image must be bundled locally');
assert.equal(isExerciseAllowed(bodyweightPush, { ...loadedAlternativeProfile, exerciseFilters: { ...loadedAlternativeProfile.exerciseFilters, preferLoadedVariants: false } }), true, 'The user must be able to keep bodyweight alternatives');
assert.equal(row.equipment.includes('bench'), false, 'The standing dumbbell row must not require a bench');
const supportedRow = exercises.find((exercise) => exercise.wgerId === 81);
const chestSupportedRow = exercises.find((exercise) => exercise.wgerId === 310);
assert(supportedRow.equipment.includes('bench'), 'A bench-supported row must require its bench');
assert.equal(supportedRow.loadMultiplier, 1, 'A one-arm bench row must count the single recorded dumbbell, not two dumbbells');
assert.equal(row.loadMultiplier, 2, 'A bilateral standing row must count both dumbbells');
assert.notEqual(getExerciseVariantKey(supportedRow), getExerciseVariantKey(chestSupportedRow), 'Single-arm and chest-supported rows must remain distinct useful variants');
for (const id of [537, 538, 1084, 543, 1463, 310, 1312, 257, 1651, 1700, 487, 272, 204]) {
  assert(exercises.some((exercise) => exercise.wgerId === id), `Reviewed useful exercise ${id} must remain available`);
}
const rowAlternatives = getSimilarExercises({ exercises: [{ exerciseId: supportedRow.id }] }, supportedRow.id, {
  ...focusProfile, equipment: ['dumbbells', 'bench', 'pullup'], preferences: {}, exerciseFilters: {},
});
assert(rowAlternatives.some((exercise) => exercise.id === row.id), 'A bench row must offer the standing dumbbell row as a replacement');
assert(rowAlternatives.some((exercise) => exercise.id === chestSupportedRow.id), 'A bench row must offer the distinct chest-supported row');
assert.equal(rowAlternatives[0].pattern, 'horizontal-pull', 'Useful rows must rank ahead of pull-ups and deadlifts');
for (const [first, second] of [[73, 538], [75, 537], [92, 272], [1801, 257], [184, 1700], [206, 1651]]) {
  assert.notEqual(getExerciseVariantKey(exercises.find((exercise) => exercise.wgerId === first)),
    getExerciseVariantKey(exercises.find((exercise) => exercise.wgerId === second)),
    'Reviewed differences in execution must not be discarded as duplicate equipment variants');
}
const curlAlternativesWithStandardCurlUsed = getSimilarExercises({
  exercises: [{ exerciseId: 'wger-95' }, { exerciseId: 'wger-92' }],
}, 'wger-95', { ...focusProfile, equipment: ['dumbbells', 'cables'], preferences: {}, exerciseFilters: {} });
assert(curlAlternativesWithStandardCurlUsed.some((exercise) => exercise.wgerId === 272),
  'A hammer curl must remain selectable even when an ordinary dumbbell curl is already in the workout');
const supportedRowGuide = await getExerciseDetails(81, 'en');
assert(supportedRowGuide.description.includes('bench') && supportedRowGuide.description.includes('one dumbbell'),
  'Bench-row instructions must agree with its image, support requirement and single-dumbbell load');
const standingRowGuide = await getExerciseDetails(1463, 'en');
assert(standingRowGuide.description.includes('pair of dumbbells'), 'The distinct standing row must have its own bilateral guide');
assert(standingRowGuide.description.includes('underhand grip'), 'The underhand row guide must explain its actual grip');
const standardStandingRowGuide = await getExerciseDetails(508, 'en');
assert(standardStandingRowGuide.description.includes('neutral grip') && standardStandingRowGuide.description.includes('No bench'),
  'The standard standing row must bundle a guide matching its grip and unsupported execution');
assert.equal(getEquipmentCoverage({ ...focusProfile, equipment: ['dumbbells'], loadInventory: { dumbbells: [10] }, exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false } }).pull, true, 'Dumbbells alone must provide the reviewed unsupported row and structural pulling coverage');

const allEquipment = [...new Set(exercises.flatMap((exercise) => exercise.equipment))];
assert(Object.values(getEquipmentCoverage({ ...focusProfile, equipment: allEquipment, exerciseFilters: { preferLoadedVariants: false } })).every(Boolean), 'A complete equipment setup must cover every structural movement family');
const styleGenerationBase = {
  ...focusProfile,
  equipment: allEquipment,
  duration: 45,
  exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false, excludeDirectCore: false, excludeCalves: false },
};
const intenseGenerated = generateWorkout({ ...styleGenerationBase, trainingStyle: 'intense' }, [], { now: 1700000100000, variation: 73 });
const balancedGenerated = generateWorkout({ ...styleGenerationBase, trainingStyle: 'balanced' }, [], { now: 1700000100000, variation: 73 });
const volumeGenerated = generateWorkout({ ...styleGenerationBase, trainingStyle: 'volume' }, [], { now: 1700000100000, variation: 73 });
assert(intenseGenerated.exercises.every((item) => {
  const exercise = exercises.find((candidate) => candidate.id === item.exerciseId);
  return item.sets.length <= (exercise.compound ? 2 : 3);
}), 'The intense style must use at most two compound sets and three accessory sets');
assert(intenseGenerated.exercises.filter((item) => !exercises.find((candidate) => candidate.id === item.exerciseId).compound)
  .every((item) => item.sets.length >= 2 && item.sets.length <= 3), 'Intense accessories must use two or three sets, including after time fitting');
assert(intenseGenerated.exercises.every((item) => item.sets.map((set) => set.targetRir).at(-1) <= 1), 'Every intense prescription must finish close to the selected effort limit');
assert(balancedGenerated.exercises.some((item) => item.sets.length === 3), 'A regular balanced workout must retain a three-set prescription where the dose requires it');
assert(volumeGenerated.exercises.every((item) => item.sets.length <= getExercisePrescription({ ...styleGenerationBase, trainingStyle: 'volume' }, exercises.find((exercise) => exercise.id === item.exerciseId)).maxSets), 'Generated volume prescriptions must respect their exercise-class set ceiling');
for (const generated of [intenseGenerated, balancedGenerated, volumeGenerated]) {
  const recalculatedMinutes = 7 + generated.exercises.reduce((sum, item) => {
    const exercise = exercises.find((candidate) => candidate.id === item.exerciseId);
    return sum + estimatePrescriptionMinutes(exercise, item);
  }, 0);
  assert.equal(generated.engine.estimatedMinutes, Math.round(recalculatedMinutes), 'Displayed workout time must be derived from the actual prescribed sets and recovery intervals');
  assert(generated.engine.estimatedMinutes <= generated.duration + SESSION_TIME_TOLERANCE_MINUTES, 'Every style must remain inside the explicit scheduling tolerance');
}
const essentialMachinePresses = exercises.filter((exercise) => ['Chest Press', 'Hammerstrength Decline Chest Press'].includes(exercise.name) && isEssentialExercise(exercise, { ...focusProfile, equipment: allEquipment, exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false } }));
assert.equal(essentialMachinePresses.length, 2, 'All reviewed machine-press alternatives must remain available after removing the essential-catalog filter');
const essentialCablePulldowns = exercises.filter((exercise) => ['Close-grip supinated lat pulldown', 'Neutral-grip chest pulldown'].includes(exercise.name) && isEssentialExercise(exercise, { ...focusProfile, equipment: allEquipment, exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false } }));
assert.equal(essentialCablePulldowns.length, 2, 'All reviewed pulldown alternatives must remain available after removing the essential-catalog filter');
const essentialPullups = exercises.filter((exercise) => ['Chin Up', 'Pull-ups'].includes(exercise.name) && isEssentialExercise(exercise, { ...focusProfile, equipment: allEquipment, exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false } }));
assert.equal(essentialPullups.length, 2, 'All reviewed pull-up alternatives must remain available after removing the essential-catalog filter');
const canonicalPullup = essentialPullups[0];
const pullupOnlyPreferences = Object.fromEntries(exercises.map((exercise) => [exercise.id, exercise.id === canonicalPullup.id ? 'normal' : 'exclude']));
const pullupOnlyProfile = {
  ...focusProfile,
  trainingStyle: 'intense',
  equipment: canonicalPullup.equipment,
  preferences: pullupOnlyPreferences,
  exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false, excludeDirectCore: false, excludeCalves: false },
};
const pullupOnlyWorkout = generateWorkout(pullupOnlyProfile, [], { targets: [canonicalPullup.primary], duration: 25, variation: 19 });
assert.equal(pullupOnlyWorkout.exercises[0].exerciseId, canonicalPullup.id, 'The isolated pull-up fixture must generate the reviewed pull-up');
assert.equal(pullupOnlyWorkout.exercises[0].sets.length, 2, 'A generated compound must never collapse to one set');
const oneSetPullupOverride = generateWorkout({
  ...pullupOnlyProfile,
  exerciseOverrides: { [canonicalPullup.id]: { maxSets: 1 } },
}, [], { targets: [canonicalPullup.primary], duration: 25, variation: 19 });
assert.equal(oneSetPullupOverride.exercises[0].sets.length, 1, 'Only an explicit per-exercise override may reduce a compound to one set');
const directCore = exercises.find((exercise) => exercise.primary === 'core' && exercise.equipment.every((item) => allEquipment.includes(item)));
const directCalves = exercises.find((exercise) => exercise.primary === 'calves' && exercise.equipment.every((item) => allEquipment.includes(item)));
const directFilterProfile = { ...focusProfile, equipment: allEquipment, exerciseFilters: { preferLoadedVariants: false, excludeDirectCore: true, excludeCalves: true } };
assert.equal(isExerciseAllowed(directCore, directFilterProfile), false, 'Direct abdominal exercises must support a global exclusion');
assert.equal(isExerciseAllowed(directCalves, directFilterProfile), false, 'Direct calf exercises must support a global exclusion');
const filteredMuscleStatus = getMuscleTrainingStatus(directFilterProfile, [], statusNow);
assert.equal(filteredMuscleStatus.core.priority, 0, 'An excluded direct muscle group must not appear as a training priority');
assert.equal(filteredMuscleStatus.calves.priority, 0, 'Excluded calves must not appear as a training priority');

const pullDaySeed = {
  id: 'previous-push-day', completedAt: Date.now() - 2 * 864e5,
  exercises: [{ exerciseId: bodyweightPush.id, sets: [{ targetReps: 8, reps: 8, targetRir: 2, rir: 2, done: true }] }],
};
const legacySplitValue = generateWorkout({ ...focusProfile, split: 'ppl', equipment: ['bodyweight'], exerciseFilters: { preferLoadedVariants: false } }, [pullDaySeed], { duration: 30, now: 1700000000000, variation: 9 });
const canonicalAdaptiveValue = generateWorkout({ ...focusProfile, split: 'adaptive', equipment: ['bodyweight'], exerciseFilters: { preferLoadedVariants: false } }, [pullDaySeed], { duration: 30, now: 1700000000000, variation: 9 });
assert.deepEqual(legacySplitValue.exercises, canonicalAdaptiveValue.exercises, 'Legacy split values must not alter the exclusively adaptive engine');

const hinge = exercises.find((exercise) => getMovementFamily(exercise) === 'hip' && exercise.compound);
assert(hinge, 'A compound hip movement must exist for stimulus-priority checks');
const exhaustedLowerHistory = [{
  id: 'exhausted-lower', completedAt: Date.now() - 36e5,
  exercises: [squat, hinge].map((exercise) => ({
    exerciseId: exercise.id,
    sets: Array.from({ length: 12 }, () => ({ targetReps: 8, reps: 8, targetRir: 2, rir: 0, weight: 50, done: true })),
  })),
}];
const stimulusOnlyNow = Date.now();
const stimulusOnlyWorkout = generateWorkout({ ...focusProfile, split: 'adaptive', equipment: allEquipment, duration: 45 }, exhaustedLowerHistory, { duration: 45, variation: 818, now: stimulusOnlyNow });
assert(!stimulusOnlyWorkout.exercises.some((item) => {
  const exercise = exercises.find((exercise) => exercise.id === item.exerciseId);
  return isPrimaryMovement(exercise) && isLowerBodyExercise(exercise);
}), 'Heavily stimulated lower primaries must yield to urgent upper movements, while direct isolations and calves remain available');
assert(stimulusOnlyWorkout.exercises.length >= 3, 'A compatible adaptive workout must never collapse to two exercises');
const ignoredRecoveryFeedbackWorkout = generateWorkout({ ...focusProfile, split: 'adaptive', equipment: allEquipment, duration: 45, recoveryFeedback: { chest: { adjustment: -20, updatedAt: stimulusOnlyNow } } }, exhaustedLowerHistory, { duration: 45, variation: 818, now: stimulusOnlyNow });
assert.deepEqual(ignoredRecoveryFeedbackWorkout.exercises, stimulusOnlyWorkout.exercises, 'Legacy recovery feedback must have no effect on stimulus-only generation');

const adaptiveWorkout = generateWorkout({
  ...focusProfile,
  split: 'adaptive',
  focusEnabled: false,
  duration: 25,
}, [], { variation: 41 });
const adaptiveFamilies = new Set(adaptiveWorkout.engine.movementFamilies);
assert.equal(adaptiveWorkout.engine.movementGroups.length, 2, 'A short workout must select two independent movement groups');
assert(adaptiveWorkout.exercises.every((item) => item.sets.length === 2), 'Short sessions must spread volume instead of overloading one exercise');
assert(adaptiveWorkout.exercises.length <= 3, 'A 25–30 minute workout must contain at most three exercises');
assert.equal(adaptiveWorkout.engine.composition.primaryMovements, 2, 'A short workout must retain two primary movements');
assert.equal(adaptiveWorkout.engine.composition.accessories, 1, 'A short workout must retain one accessory');
assert.equal(adaptiveWorkout.engine.version, ENGINE_VERSION, 'The workout must preserve the programming model version');
const adaptiveOverview = getAdaptiveTrainingOverview({ ...focusProfile, duration: 25 }, [], 25, adaptiveWorkout.createdAt);
assert.deepEqual(adaptiveOverview.plannedFamilies.map((family) => family.id), adaptiveWorkout.engine.movementGroups, 'The workout must consume the compatible movement queue shown in the urgency view');
assert(adaptiveOverview.families.length > adaptiveWorkout.engine.movementFamilies.length, 'The status UI must retain lower-priority compatible families instead of truncating urgency to the current workout');
assert.deepEqual([...adaptiveFamilies].sort(), [...new Set(adaptiveWorkout.exercises.map((item) => getMovementFamily(getWorkoutExercise(item))).filter(Boolean))].sort(), 'Family metadata must describe all selected work');
const armAccessoryPreferences = Object.fromEntries(exercises
  .filter((exercise) => !exercise.compound && !['biceps', 'triceps'].includes(exercise.primary))
  .map((exercise) => [exercise.id, 'exclude']));
const pullWithFreshAntagonist = generateWorkout({
  ...focusProfile,
  equipment: allEquipment,
  duration: 30,
  trainingStyle: 'intense',
  preferences: armAccessoryPreferences,
  exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false, excludeDirectCore: true, excludeCalves: true },
}, [], { targets: ['back', 'quads'], duration: 30, now: 1700000000000, variation: 512 });
const directArmAccessories = pullWithFreshAntagonist.exercises
  .map((item) => exercises.find((exercise) => exercise.id === item.exerciseId))
  .filter((exercise) => !exercise.compound && ['biceps', 'triceps'].includes(exercise.primary));
assert.equal(directArmAccessories[0]?.primary, 'triceps', 'A pull workout must prefer fresh triceps over mechanically appending biceps after back');
const sparseEquipmentWorkout = generateWorkout({ ...focusProfile, equipment: ['barbell', 'bench'], split: 'adaptive', duration: 30 }, [], { variation: 410 });
assert(sparseEquipmentWorkout.exercises.length > 0, 'Adaptive ranking must fall back to a family compatible with sparse equipment');
assert(sparseEquipmentWorkout.exercises.every((item) => isExerciseAllowed(exercises.find((exercise) => exercise.id === item.exerciseId), { ...focusProfile, equipment: ['barbell', 'bench'] })), 'Sparse-equipment fallback must remain executable');
const filteredAdaptive = generateWorkout({ ...directFilterProfile, goal: 'muscle', split: 'adaptive', focusEnabled: false, duration: 60 }, [], { variation: 44 });
assert(filteredAdaptive.exercises.every((item) => {
  const exercise = exercises.find((candidate) => candidate.id === item.exerciseId);
  return exercise.primary !== 'core' && exercise.primary !== 'calves' && !/snatch|clean|jerk|thruster|burpee/i.test(exercise.name);
}), 'The generated hypertrophy workout must enforce global filters and exclude hybrid power movements');

const adaptiveWithTwoLegacyDays = generateWorkout({
  ...focusProfile,
  split: 'adaptive',
  focusEnabled: false,
  weeklyDays: 2,
  duration: 45,
}, [], { variation: 42 });
const adaptiveWithSixLegacyDays = generateWorkout({ ...focusProfile, split: 'adaptive', focusEnabled: false, weeklyDays: 6, duration: 45 }, [], { variation: 42 });
assert.deepEqual(adaptiveWithSixLegacyDays.engine.movementFamilies, adaptiveWithTwoLegacyDays.engine.movementFamilies, 'Legacy planned-day values must no longer change an adaptive workout');
assert.equal(adaptiveWithTwoLegacyDays.engine.movementGroups.length, 2, 'A regular adaptive workout must select two independent primary groups');
assert(adaptiveWithTwoLegacyDays.exercises.length <= 6, 'A first 45-minute workout must remain capped at six exercises');
assert(adaptiveWithTwoLegacyDays.engine.composition.compounds <= 2, 'A 45-minute workout must contain at most two compound exercises');
assert(adaptiveWithTwoLegacyDays.engine.estimatedMinutes <= 45 + SESSION_TIME_TOLERANCE_MINUTES, 'A 45-minute workout must respect the explicit scheduling tolerance');
assert.deepEqual(getWeeklyTargets({ ...profile, split: 'ppl' }), getWeeklyTargets(profile), 'Retired split values must not alter adaptive dose targets');

const upperBodyFatigue = [{
  id: 'upper-body-fatigue',
  completedAt: Date.now() - 36e5,
  exercises: [bench, row].map((exercise) => ({
    exerciseId: exercise.id,
    sets: Array.from({ length: 6 }, () => ({ ...baseSet, reps: 10, rir: 0 })),
  })),
}];
const lowerPriorityWorkout = generateWorkout({
  ...focusProfile,
  split: 'adaptive',
  focusEnabled: false,
  duration: 60,
}, upperBodyFatigue, { variation: 46 });
assert(
  lowerPriorityWorkout.exercises.map(getWorkoutExercise).filter((exercise) => isPrimaryMovement(exercise) && isLowerBodyExercise(exercise)).length <= 2,
  'A longer workout may combine complementary lower movements within its primary cap',
);
const shortLowerPriorityWorkout = generateWorkout({
  ...focusProfile,
  split: 'adaptive',
  focusEnabled: false,
  duration: 25,
}, upperBodyFatigue, { variation: 47 });
assert(shortLowerPriorityWorkout.exercises.length <= 3, 'The forced lower-priority workout must remain short');
assert.equal(
  shortLowerPriorityWorkout.exercises
    .map((item) => exercises.find((exercise) => exercise.id === item.exerciseId))
    .filter((exercise) => isPrimaryMovement(exercise) && isLowerBodyExercise(exercise)).length,
  1,
  'A short lower-priority workout must retain one lower primary while allowing lower isolations',
);

const legExtension = exercises.find((exercise) => exercise.pattern === 'knee-extension' && exercise.primary === 'quads');
assert(legExtension, 'A direct quadriceps exercise must exist for adaptive muscle-priority checks');
const saturatedQuadsHistory = [{
  id: 'saturated-quads',
  completedAt: Date.now() - 36e5,
  exercises: [{
    exerciseId: legExtension.id,
    sets: Array.from({ length: 8 }, () => ({ ...baseSet, reps: 10, rir: 0 })),
  }],
}];
const gluteOpportunityWorkout = generateWorkout({
  ...focusProfile,
  equipment: [...new Set([...focusProfile.equipment, 'machines'])],
  split: 'adaptive',
  focusEnabled: false,
  duration: 25,
}, saturatedQuadsHistory, { variation: 48 });
const gluteOpportunityOverview = getAdaptiveTrainingOverview({
  ...focusProfile,
  equipment: [...new Set([...focusProfile.equipment, 'machines'])],
  duration: 25,
}, saturatedQuadsHistory, 25, gluteOpportunityWorkout.createdAt);
const lowerUrgencyOrder = gluteOpportunityOverview.families.map((family) => family.id);
assert(lowerUrgencyOrder.indexOf('hip') < lowerUrgencyOrder.indexOf('knee'), 'Fresh glutes and hamstrings must outrank quadriceps after quadriceps stimulus is covered');

const settingsFingerprint = getWorkoutSettingsFingerprint(focusProfile);
assert.equal(getWorkoutSettingsFingerprint({ ...focusProfile, exerciseLanguage: 'it', cloud: { webDavUrl: 'https://example.test' } }), settingsFingerprint, 'Language and cloud settings must not invalidate an existing workout');
assert.notEqual(getWorkoutSettingsFingerprint({ ...focusProfile, targetRir: 1 }), settingsFingerprint, 'A training setting such as target RIR must invalidate an existing workout');
assert.notEqual(getWorkoutSettingsFingerprint({ ...focusProfile, exerciseFilters: { excludeDirectCore: true } }), settingsFingerprint, 'Exercise filters must invalidate an existing workout');
const preparedAt = Date.now() - 2 * 36e5;
const freshPrepared = generateWorkout(focusProfile, [], { now: preparedAt, variation: 1 });
assert.equal(isPreparedWorkoutStale(freshPrepared, focusProfile, [], preparedAt + 1000), false, 'A newly prepared workout must remain reusable');
assert.equal(isPreparedWorkoutStale(freshPrepared, { ...focusProfile, targetRir: 1 }, [], preparedAt + 1000), true, 'Changed training settings must stale a prepared workout');
assert.equal(isPreparedWorkoutStale(freshPrepared, focusProfile, [{ ...hardHistory[0], completedAt: preparedAt + 1000 }], preparedAt + 2000), true, 'New completed training data must stale an older prepared workout');
assert.equal(isPreparedWorkoutStale({ ...freshPrepared, startedAt: preparedAt + 500 }, { ...focusProfile, targetRir: 1 }, [], preparedAt + 1000), false, 'An opened workout must never be regenerated underneath the user');

const migrationNow = Date.now();
const oldRotationWorkout = startWorkout(generateWorkout(focusProfile, [], {
  targets: ['chest'], duration: 30, now: migrationNow - 3 * 864e5, variation: 221,
}), migrationNow - 2 * 36e5);
oldRotationWorkout.engine.version = ENGINE_VERSION - 1;
const oldRotationExercise = exercises.find((exercise) => exercise.id === oldRotationWorkout.exercises[0].exerciseId);
const oldRotationHistory = [{
  id: 'old-engine-fixed-exercise',
  completedAt: migrationNow - 2 * 864e5,
  exercises: [{
    exerciseId: oldRotationExercise.id,
    sets: [{ targetReps: 8, reps: 8, targetRir: 2, rir: 2, weight: 10, done: true }],
  }],
}];
const migratedRotationWorkout = migrateWorkoutToCurrentEngine(oldRotationWorkout, focusProfile, oldRotationHistory, migrationNow);
assert.equal(migratedRotationWorkout.engine.version, ENGINE_VERSION, 'An active workout from an older engine must migrate to the current programming model');
assert.equal(migratedRotationWorkout.startedAt, oldRotationWorkout.startedAt, 'Active-workout migration must preserve elapsed-session timing');
assert(!migratedRotationWorkout.exercises.some((item) => item.exerciseId === oldRotationExercise.id), 'An untouched old fixed exercise must adopt the current multifrequency rotation');
assert(migratedRotationWorkout.exercises.some((item) => oldRotationWorkout.targetMuscles.includes(exercises.find((exercise) => exercise.id === item.exerciseId)?.primary)), 'Migration must preserve at least one old workout target while allowing a complementary movement pattern');

const partiallyCompletedOldWorkout = structuredClone(oldRotationWorkout);
partiallyCompletedOldWorkout.exercises[0].sets[0] = {
  ...partiallyCompletedOldWorkout.exercises[0].sets[0], done: true, reps: 7, rir: 1,
};
const migratedPartialWorkout = migrateWorkoutToCurrentEngine(partiallyCompletedOldWorkout, focusProfile, oldRotationHistory, migrationNow);
const protectedExercise = migratedPartialWorkout.exercises.find((item) => item.exerciseId === oldRotationExercise.id);
assert(protectedExercise, 'Migration must retain an exercise once the user has completed one of its sets');
assert.deepEqual(protectedExercise.sets[0], partiallyCompletedOldWorkout.exercises[0].sets[0], 'Migration must never rewrite completed-set evidence');

adaptiveWithTwoLegacyDays.completedAt = Date.now() - 36e5;
adaptiveWithTwoLegacyDays.exercises.forEach((item) => item.sets.forEach((set) => { set.done = true; set.rir = 2; }));
const nextAdaptive = generateWorkout({ ...focusProfile, split: 'adaptive', focusEnabled: false, duration: 45 }, [adaptiveWithTwoLegacyDays], { variation: 43 });
assert(nextAdaptive.engine.movementFamilies.some((family) => !adaptiveWithTwoLegacyDays.engine.movementFamilies.includes(family)), 'Updated stimulus urgency must rotate at least one movement family from the previous workout');

const highFatigueHistory = [{
  id: 'high-fatigue',
  completedAt: Date.now() - 36e5,
  exercises: [{
    exerciseId: bench.id,
    sets: Array.from({ length: 6 }, () => ({ ...baseSet, reps: 10, rir: 0 })),
  }],
}];
const stimulusPrescriptionNow = Date.now();
const fatigueAdjusted = generateWorkout(profile, highFatigueHistory, { targets: ['chest'], duration: 25, now: stimulusPrescriptionNow });
assert.equal(fatigueAdjusted.exercises[0].targetRir, 2, 'Recent stimulus must not silently change the RIR explicitly chosen by the user');
const feedbackAdjusted = generateWorkout({ ...profile, recoveryFeedback: { chest: { adjustment: -20, updatedAt: stimulusPrescriptionNow } } }, highFatigueHistory, { targets: ['chest'], duration: 25, now: stimulusPrescriptionNow });
assert.deepEqual(feedbackAdjusted.exercises, fatigueAdjusted.exercises, 'Removed recovery feedback must not change set count or prescription');

const staleHistory = structuredClone(hardHistory);
staleHistory[0].completedAt = Date.now() - 11 * 864e5;
assert.equal(isReturningAfterBreak(staleHistory), true, 'More than ten days without training must trigger gradual return mode');
const returnWorkout = generateWorkout({ ...profile, duration: 60 }, staleHistory, { targets: ['chest'], duration: 60 });
assert.equal(returnWorkout.engine.returningFromBreak, true, 'The workout must expose gradual return mode');
assert(returnWorkout.exercises.every((item) => item.sets.length <= 2), 'Gradual return mode must cap each exercise at two sets');

const gradualProgressHistory = [{
  id: 'gradual-progress',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 2 }, () => ({ ...baseSet, targetReps: 8, reps: 8, rir: 2 })) }],
}];
const gradualProgress = generateWorkout(profile, gradualProgressHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(gradualProgress.sets[0].weight, 60, 'Double progression must keep load while the top of the rep range is not reached');
assert.equal(gradualProgress.sets[0].reps, 9, 'Completing every prescribed set must advance exactly one repetition level at the same load');
assert.equal(gradualProgress.progressionStep, 'reps');

const maximumUpdateNow = Date.now();
const exactMaximumWorkout = finalizeWorkoutPerformance({
  id: 'maximum-baseline',
  completedAt: maximumUpdateNow - 2 * 864e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 2 }, () => ({
    ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 8, targetRir: 2, rir: 2,
  })) }],
}, []);
const improvedMaximumWorkout = finalizeWorkoutPerformance({
  id: 'maximum-improved',
  completedAt: maximumUpdateNow - 864e5,
  exercises: [{ exerciseId: bench.id, sets: [
    { ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 8, targetRir: 2, rir: 2 },
    { ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 8, targetRir: 2, rir: 3 },
  ] }],
}, [exactMaximumWorkout]);
const storedMaximum = improvedMaximumWorkout.exercises[0].performanceCalibration;
assert.equal(storedMaximum.kind, 'e1rm', 'Completing a loaded exercise must persist its updated estimated maximum');
assert(storedMaximum.estimatedMaximum > storedMaximum.previousMaximum, 'Extra RIR on the final set must increase the persisted exercise maximum');
const maximumDrivenPrescription = generateWorkout(profile, [exactMaximumWorkout, improvedMaximumWorkout], { targets: ['chest'], duration: 25, now: maximumUpdateNow }).exercises[0];
assert.equal(maximumDrivenPrescription.sets[0].weight, 60, 'The next prescription must start from the persisted exercise maximum at the available load');
assert.equal(maximumDrivenPrescription.sets[0].reps, 9, 'The next prescription must derive repetitions from the increased maximum, not increment the previous workout directly');
assert.deepEqual(maximumDrivenPrescription.sets.map((set) => set.targetReps), [9, 9], 'Extra final-set RIR may add only one repetition level, not jump to the estimated ceiling');
assert.equal(maximumDrivenPrescription.progressionStep, 'reps');

const tiredButMaintainedWorkout = finalizeWorkoutPerformance({
  id: 'temporary-fatigue-maintained',
  completedAt: maximumUpdateNow - 12 * 36e5,
  exercises: [{
    exerciseId: bench.id,
    underperformanceDecision: 'maintain',
    performanceEvidence: { estimatedMaximum: exactMaximumWorkout.exercises[0].performanceCalibration.estimatedMaximum },
    sets: [
      { ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 8, targetRir: 2, rir: 2 },
      { ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 6, targetRir: 2, rir: 0 },
    ],
  }],
}, [exactMaximumWorkout]);
assert.equal(tiredButMaintainedWorkout.exercises[0].performanceCalibration.decision, 'maintain-prescription', 'Temporary fatigue must be serialized as an explicit calibration decision');
assert.equal(tiredButMaintainedWorkout.exercises[0].performanceCalibration.change, 0, 'Temporary fatigue must not lower the persisted exercise maximum');
assert.equal(
  tiredButMaintainedWorkout.exercises[0].performanceCalibration.estimatedMaximum,
  exactMaximumWorkout.exercises[0].performanceCalibration.estimatedMaximum,
  'Choosing to maintain must preserve the previous maximum exactly',
);
const maintainedNextPrescription = generateWorkout(profile, [exactMaximumWorkout, tiredButMaintainedWorkout], { targets: ['chest'], duration: 25, now: maximumUpdateNow }).exercises[0];
assert.equal(maintainedNextPrescription.sets[0].weight, 60, 'Temporary fatigue must not reduce the next working load');
assert.equal(maintainedNextPrescription.sets[0].reps, 8, 'Temporary fatigue must not reduce the next repetition prescription');
const deliberatelyReducedWorkout = finalizeWorkoutPerformance({
  id: 'underperformance-recalibrated',
  completedAt: maximumUpdateNow - 6 * 36e5,
  exercises: [{
    exerciseId: bench.id,
    underperformanceDecision: 'recalibrate',
    sets: [
      { ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 8, targetRir: 2, rir: 2 },
      { ...baseSet, targetWeight: 60, weight: 60, targetReps: 8, reps: 6, targetRir: 2, rir: 3 },
    ],
  }],
}, [exactMaximumWorkout]);
assert.equal(deliberatelyReducedWorkout.exercises[0].performanceCalibration.decision, 'recalibrate-down', 'Choosing a reduction must be persisted distinctly from temporary fatigue');
assert(deliberatelyReducedWorkout.exercises[0].performanceCalibration.estimatedMaximum < exactMaximumWorkout.exercises[0].performanceCalibration.estimatedMaximum, 'An explicit reduction must lower the maximum even if the recorded RIR would otherwise offset the missing repetitions');
const reducedNextPrescription = generateWorkout(profile, [exactMaximumWorkout, deliberatelyReducedWorkout], { targets: ['chest'], duration: 25, now: maximumUpdateNow }).exercises[0];
assert.equal(reducedNextPrescription.sets[0].weight, 60, 'An isolated shortfall must preserve the recently demonstrated load');
assert(reducedNextPrescription.sets.every((set) => set.targetReps === 8), 'Recalibration must retain a comparable level demonstrated recently');
const expiredBaseline = { ...exactMaximumWorkout, completedAt: maximumUpdateNow - 22 * 864e5 };
const withoutRecentBaseline = generateWorkout(profile, [expiredBaseline, deliberatelyReducedWorkout], { targets: ['chest'], duration: 25, now: maximumUpdateNow }).exercises[0];
assert.equal(withoutRecentBaseline.sets[0].weight, 60, 'Six repetitions should retain the weight below the nominal range');
assert(withoutRecentBaseline.sets.every((set) => set.targetReps === 6), 'Expired evidence must not prevent recalibration');
assert.equal(withoutRecentBaseline.calibrationBelowRange, true, 'Below-range repetitions must be marked in the prescription');
const improvedCompletionInsights = getWorkoutCompletionInsights(improvedMaximumWorkout, [exactMaximumWorkout]);
assert.equal(improvedCompletionInsights.counts.maintained, 1, 'Extra RIR alone leaves observed work unchanged');
assert.equal(improvedCompletionInsights.counts.records, 1, 'The completion summary must recognize a new personal record');
assert.equal(improvedCompletionInsights.bestImprovement, null, 'Work improvement must reflect actual load and reps');
const maintainedCompletionInsights = getWorkoutCompletionInsights(tiredButMaintainedWorkout, [exactMaximumWorkout]);
assert.equal(maintainedCompletionInsights.counts.maintained, 1, 'A temporary-fatigue choice must be shown as maintained, not as a regression');
assert.equal(maintainedCompletionInsights.items[0].decision, 'maintain-prescription', 'The completion insight must explain why an underperforming result was held');
const declinedCompletionInsights = getWorkoutCompletionInsights(deliberatelyReducedWorkout, [exactMaximumWorkout]);
assert.equal(declinedCompletionInsights.counts.declined, 1, 'An explicit downward recalibration must be visible in the completion summary');
assert(declinedCompletionInsights.items[0].maximumChange < 0, 'The completion summary must expose the magnitude of a regression');

const overPerformedHistory = [{
  id: 'over-performed-reps',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 3 }, () => ({
    ...baseSet, targetReps: 8, reps: 10, targetRir: 2, rir: 2,
  })) }],
}];
const overPerformedProgress = generateWorkout(profile, overPerformedHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(overPerformedProgress.sets[0].weight, 60, 'Exceeding prescribed reps must retain the load actually performed');
assert(overPerformedProgress.sets.every((set) => set.reps === 11), 'Extra completed repetitions must become the baseline for the next prescription');
assert.equal(overPerformedProgress.progressionStep, 'reps', 'The repetition badge must reflect an increase from completed repetitions');

const reportedExtraRepHistory = [{
  id: 'actual-thirteen-twelve', completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: [13, 12].map((reps, index) => ({
    ...baseSet, targetReps: 11, reps, targetRir: 2, rir: index ? 2 : null,
  })) }],
}];
const actualRepProgress = generateWorkout({
  ...profile, exerciseOverrides: { [bench.id]: { minReps: 8, maxReps: 15 } },
}, reportedExtraRepHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.deepEqual(actualRepProgress.sets.map((set) => set.targetReps), [13, 13], '11/11 prescribed and 13/12 completed must progress to a uniform target');
assert(actualRepProgress.sets.every((set) => set.weight === 60), 'Actual-repetition progression must retain the performed load below the range ceiling');
assert.equal(actualRepProgress.progressionStep, 'reps');

const unevenOverPerformedHistory = [{
  ...overPerformedHistory[0],
  exercises: [{ exerciseId: bench.id, sets: [10, 12, 10].map((reps) => ({
    ...baseSet, targetReps: 8, reps, targetRir: 2, rir: 2,
  })) }],
}];
const unevenOverPerformedProgress = generateWorkout(profile, unevenOverPerformedHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(unevenOverPerformedProgress.sets[0].weight, 60);
assert.deepEqual(unevenOverPerformedProgress.sets.map((set) => set.reps), [12, 12], 'Uniform targets must advance beyond the completed volume of the retained sets');

const slightlyUnderPerformedHistory = [{
  id: 'slightly-under-performed-reps',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 3 }, () => ({
    ...baseSet, targetReps: 10, reps: 9, targetRir: 2, rir: 2,
  })) }],
}];
const slightlyUnderProgress = generateWorkout({ ...profile, loadInventory: { barbell: [50, 60] } }, slightlyUnderPerformedHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(slightlyUnderProgress.sets[0].weight, 60, 'Missing one repetition must not cause an unnecessary load drop');
assert.equal(slightlyUnderProgress.sets[0].reps, 10, 'A shortfall must hold the prescription until recalibration is requested');
assert.equal(slightlyUnderProgress.progressionStep, 'hold', 'The first observed maximum must establish the corrected baseline without a misleading regression label');

const doseWorkout = (id, reps) => ({
  id,
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, targetReps: 10, reps, targetRir: 2, rir: 2 }] }],
});
const underDose = getWeeklyMuscleLoad([doseWorkout('under-dose', 5)]).volume.chest;
const exactDose = getWeeklyMuscleLoad([doseWorkout('exact-dose', 10)]).volume.chest;
const overDose = getWeeklyMuscleLoad([doseWorkout('over-dose', 12)]).volume.chest;
assert(underDose < exactDose && exactDose < overDose, 'Adaptive volume must use actual repetitions above and below the prescription');

const loadProgressHistory = [{
  id: 'load-progress',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 2 }, () => ({ ...baseSet, targetReps: 12, reps: 12, rir: 2 })) }],
}];
const loadProgress = generateWorkout(profile, loadProgressHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(loadProgress.sets[0].weight, 60, 'The engine must not invent a heavier load when the available inventory is empty');
assert.equal(loadProgress.sets[0].reps, 12, 'Without a real higher load, the prescription must remain at the top of the range');
assert.equal(loadProgress.progressionStep, 'top');
const exactLoadHistory = structuredClone(loadProgressHistory);
exactLoadHistory[0].exercises[0].sets[0].weight = 61.2;
const exactLoadProgress = generateWorkout({ ...profile, loadInventory: { barbell: [] } }, exactLoadHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(exactLoadProgress.sets[0].weight, null, 'Clearing an inventory must request recalibration instead of resurrecting a removed load');
assert.equal(exactLoadProgress.needsInitialLoad, true, 'An exercise without any declared available load must visibly request a new load');
const inventoriedProfile = { ...profile, loadInventory: { barbell: [60, 61, 62.5] } };
assert.deepEqual(getAvailableLoads(bench, inventoriedProfile), [60, 61, 62.5], 'The engine must read the user’s actual available barbell loads');
const inventoriedProgress = generateWorkout(inventoriedProfile, loadProgressHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(inventoriedProgress.sets[0].weight, 61, 'Load progression must choose the smallest real available weight instead of a fixed increment');
assert.equal(inventoriedProgress.sets[0].reps, 8, 'After increasing load, strict double progression must restart from the bottom of the repetition range');
const belowTopLoadHistory = [{
  id: 'below-top-load-gate',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 3 }, () => ({
    ...baseSet, targetReps: 10, reps: 10, targetRir: 2, rir: 4,
  })) }],
}];
const belowTopLoadProgress = generateWorkout(inventoriedProfile, belowTopLoadHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(belowTopLoadProgress.sets[0].weight, 60, 'A higher estimated maximum must not raise load before every work set reaches the top of the rep range');
assert.notEqual(belowTopLoadProgress.progressionStep, 'load', 'Estimated capacity alone must never skip the repetition ladder');
const dumbbellCurl = exercises.find((exercise) => exercise.name === 'Biceps Curls With Dumbbell');
const manualCurlProfile = {
  ...profile,
  trainingStyle: 'intense',
  equipment: ['dumbbells'],
  loadInventory: { dumbbells: [17] },
  preferences: Object.fromEntries(exercises.map((exercise) => [exercise.id, exercise.id === dumbbellCurl.id ? 'normal' : 'exclude'])),
  exerciseOverrides: { [dumbbellCurl.id]: { minReps: 8, maxReps: 12 } },
};
for (const targetReps of [10, 12]) {
  const sevenKiloProfile = { ...manualCurlProfile, loadInventory: { dumbbells: [7] } };
  const sevenKiloHistory = [{
    id: 'seven-kilo-twelve-reps',
    completedAt: Date.now() - 36e5,
    exercises: [{ exerciseId: dumbbellCurl.id, sets: [2, 1, 0].map((rir) => ({
      done: true, weight: 7, targetWeight: 7, targetReps, reps: 12, targetRir: rir, rir,
    })) }],
  }];
  const next = generateWorkout(sevenKiloProfile, sevenKiloHistory, { targets: ['biceps'], duration: 45 }).exercises[0];
  assert(next.sets.every((set) => set.weight === 7 && set.targetReps === 12), 'Completed top-range repetitions must remain at the ceiling when no higher load is available');
  assert.equal(next.progressionStep, 'top', 'Holding completed top-range repetitions must not advertise extra reps');
}
const manualCurlHistory = [{
  id: 'manual-curl-load',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: dumbbellCurl.id, sets: Array.from({ length: 3 }, (_, index) => ({
    done: true, weight: 17, targetWeight: 15, targetReps: 8, reps: 10,
    targetRir: [2, 1, 0][index], rir: [2, 1, 0][index],
  })) }],
}];
const manualCurlProgress = generateWorkout(manualCurlProfile, manualCurlHistory, { targets: ['biceps'], duration: 45 }).exercises[0];
assert.equal(manualCurlProgress.sets[0].weight, 17, 'A manually performed and inventoried dumbbell load must override the older target weight');
assert.equal(manualCurlProgress.sets[0].reps, 10, 'Manual reps at the overridden load must calibrate the next prescription from actual performance');
assert.deepEqual(manualCurlProgress.targetRirs, [2, 1, 0], 'Intense accessories must approach failure progressively and reserve failure for their final set');
const wholeExerciseSurplusHistory = [{
  id: 'whole-exercise-volume-surplus',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: dumbbellCurl.id, sets: [12, 12, 9].map((reps, index) => ({
    done: true, weight: 17, targetWeight: 17, targetReps: 10, reps,
    targetRir: [2, 1, 0][index], rir: [2, 1, 0][index],
  })) }],
}];
const wholeExerciseProgress = getExerciseProgress(wholeExerciseSurplusHistory, dumbbellCurl.id);
assert(wholeExerciseProgress.latestRepVolumeRatio > 1.09, 'Progress must retain the completed whole-exercise volume ratio');
const progressedFromWholeVolume = generateWorkout(manualCurlProfile, wholeExerciseSurplusHistory, { targets: ['biceps'], duration: 45 }).exercises[0];
assert(progressedFromWholeVolume.sets.every((set) => set.reps === 10), 'A total-volume surplus must not compensate for a failed set');
assert(progressedFromWholeVolume.performanceEvidence.repVolumeRatio > 1.09, 'Whole-exercise volume progression must be visible in workout metadata');
const unevenElevenRepHistory = [{
  id: 'eleven-eleven-ten',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: dumbbellCurl.id, sets: [11, 11, 10].map((reps, index) => ({
    done: true, weight: 17, targetWeight: 17, targetReps: 10, reps,
    targetRir: [2, 1, 0][index], rir: [2, 1, 0][index],
  })) }],
}];
const gradualElevenRepProgress = generateWorkout(manualCurlProfile, unevenElevenRepHistory, { targets: ['biceps'], duration: 45 }).exercises[0];
assert.deepEqual(gradualElevenRepProgress.sets.map((set) => set.targetReps), [11, 11, 11], 'Completing 11/11/10 must advance the common target from the weakest set');
assert.equal(
  gradualElevenRepProgress.sets.reduce((sum, set) => sum + set.targetReps, 0),
  11 * 3,
  'Successful sets must each progress from their completed repetitions',
);
const failedElevenRepTarget = [{
  id: 'failed-eleven-rep-target',
  completedAt: Date.now() - 36e5,
  exercises: [{
    exerciseId: dumbbellCurl.id,
    performanceCalibration: {
      version: 1,
      kind: 'e1rm',
      estimatedMaximum: estimateOneRepMax(17, 12, 0),
      previousMaximum: estimateOneRepMax(17, 12, 0),
      change: 0,
      decision: 'maintain-prescription',
    },
    sets: [11, 11, 10].map((reps, index) => ({
      done: true, weight: 17, targetWeight: 17, targetReps: 11, reps,
      targetRir: [2, 1, 0][index], rir: [2, 1, 0][index],
    })),
  }],
}];
const heldFailedTarget = generateWorkout(manualCurlProfile, failedElevenRepTarget, { targets: ['biceps'], duration: 45 }).exercises[0];
assert.deepEqual(heldFailedTarget.sets.map((set) => set.targetReps), [11, 11, 11], 'Failing an 11/11/11 target with 11/11/10 must never increase the next prescription to 12/12/12');
failedElevenRepTarget[0].exercises[0].performanceCalibration.decision = 'recalibrate-down';
const reducedFailedTarget = generateWorkout(manualCurlProfile, failedElevenRepTarget, { targets: ['biceps'], duration: 45 }).exercises[0];
assert.deepEqual(reducedFailedTarget.sets.map((set) => set.targetReps), [10, 10, 10], 'Choosing downward recalibration after a failed target must not prescribe more volume than was completed');
const heavierOverrideHistory = [{
  id: 'whole-exercise-load-volume-surplus',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: dumbbellCurl.id, sets: [9, 9, 9].map((reps, index) => ({
    done: true, weight: 20, targetWeight: 17, targetReps: 10, reps,
    targetRir: [2, 1, 0][index], rir: [2, 1, 0][index],
  })) }],
}];
const heavierOverrideProgress = generateWorkout({
  ...manualCurlProfile,
  loadInventory: { dumbbells: [17, 20] },
}, heavierOverrideHistory, { targets: ['biceps'], duration: 45 }).exercises[0];
assert.equal(heavierOverrideProgress.sets[0].weight, 20, 'A heavier manual load must become the next working load when its total load-volume exceeded the prescription');
assert.equal(heavierOverrideProgress.sets[0].reps, 9, 'Recalibrating to a heavier manual load must retain demonstrated repetitions without stacking a fictitious extra rep');
assert(heavierOverrideProgress.performanceEvidence.loadVolumeRatio > 1.05, 'The recalibration metadata must retain total weight-by-repetition volume');
const failureStyleHistory = [{
  id: 'failure-style-history',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: [
    { ...baseSet, weight: 60, targetWeight: 60, targetReps: 8, reps: 8, targetRir: 0, rir: 0 },
    { ...baseSet, weight: 60, targetWeight: 60, targetReps: 8, reps: 8, targetRir: 0, rir: 0 },
  ] }],
}];
const easierStyleProfile = {
  ...profile,
  trainingStyle: 'volume',
  loadInventory: { barbell: [50, 60] },
};
const recalibratedStyleWorkout = generateWorkout(easierStyleProfile, failureStyleHistory, { targets: ['chest'], duration: 45 }).exercises[0];
assert.equal(recalibratedStyleWorkout.sets[0].weight, 50, 'Moving from failure work to a higher-RIR style must choose a real lower load when the demonstrated capacity no longer supports the rep range');
assert.equal(recalibratedStyleWorkout.progressionStep, 'effort-adjustment', 'A style switch must be recorded as effort recalibration, not ordinary progression');
assert.deepEqual(recalibratedStyleWorkout.targetRirs, [3, 3, 2], 'The recalibrated workout must retain the complete new per-set RIR sequence');
const unavailableStyleLoad = generateWorkout({ ...easierStyleProfile, loadInventory: { barbell: [60] } }, failureStyleHistory, { targets: ['chest'], duration: 45 }).exercises[0];
assert.equal(unavailableStyleLoad.needsInitialLoad, true, 'If no safe lower load exists after an effort-style change, the app must request recalibration instead of inventing a weight');
assert.equal(unavailableStyleLoad.progressionStep, 'recalibrate-load');
const chestPress = exercises.find((exercise) => exercise.name === 'Chest Press');
const legPress = exercises.find((exercise) => exercise.name === 'Leg Press');
const machineInventoryProfile = {
  ...profile,
  equipment: ['machines'],
  loadInventory: { machines: [999] },
  exerciseLoadInventory: { [chestPress.id]: [20, 25], [legPress.id]: [80, 90] },
};
assert.deepEqual(getAvailableLoads(chestPress, machineInventoryProfile), [20, 25], 'Machine stacks must be remembered per exercise');
assert.deepEqual(getAvailableLoads(legPress, machineInventoryProfile), [80, 90], 'Different machines must never share a fictitious global stack');
assert.deepEqual(getAvailableLoads(chestPress, { ...machineInventoryProfile, exerciseLoadInventory: {} }), [], 'A retired global machine inventory must not resurrect removed exercise loads');

const unevenProgressHistory = [{
  id: 'uneven-progress',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: [
    { ...baseSet, targetReps: 12, reps: 5, rir: 2 },
    { ...baseSet, targetReps: 12, reps: 5, rir: 2 },
    { ...baseSet, targetReps: 12, reps: 12, rir: 2 },
  ] }],
}];
const unevenProgress = generateWorkout(profile, unevenProgressHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(unevenProgress.sets[0].weight, 60, 'Failed sets must hold the load pending an explicit recalibration');
assert.equal(unevenProgress.progressionStep, 'hold', 'One successful set must not compensate for failed sets');
assert.notEqual(unevenProgress.progressionStep, 'load', 'Load progression must evaluate the whole prescription');

const mixedLoadHistory = [{
  id: 'mixed-loads',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bench.id, sets: [60, 70].map((weight) => ({ ...baseSet, weight, reps: 8, targetReps: 8, rir: 2 })) }],
}];
const mixedLoadProgress = getExerciseProgress(mixedLoadHistory, bench.id);
assert.equal(mixedLoadProgress.lastWeight, 70, 'A mixed-load session must select a load actually performed, never an arithmetic midpoint');
assert.equal(mixedLoadProgress.latestTargetReps, 8, 'The selected real load must retain its comparable repetition evidence');
const removedLoadPrescription = generateWorkout({ ...profile, loadInventory: { barbell: [60, 65] } }, mixedLoadHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(removedLoadPrescription.sets[0].weight, 65, 'If equipment availability changes, the next prescription must use an available load');
const unavailablePerformedLoad = [{
  id: 'unavailable-performed-load', completedAt: Date.now() - 1000,
  exercises: [{ exerciseId: bench.id, sets: [{ ...baseSet, weight: 68, reps: 8, targetReps: 8, rir: 2 }] }],
}];
const safeInventoryAdjustment = generateWorkout({ ...profile, loadInventory: { barbell: [60, 70] } }, unavailablePerformedLoad, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(safeInventoryAdjustment.sets[0].weight, 60, 'Removing a performed load must select a lower available load, never silently round upward');
assert.equal(safeInventoryAdjustment.sets[0].reps, 8, 'Changing inventory must hold repetitions instead of progressing load and reps together');
assert.equal(safeInventoryAdjustment.progressionStep, 'load-adjustment');
const reducedDuringSessionHistory = [{
  id: 'reduced-during-session', completedAt: Date.now() - 1000,
  exercises: [{ exerciseId: bench.id, sets: [
    { ...baseSet, weight: 60, targetWeight: 60, reps: 8, targetReps: 8, rir: 2 },
    { ...baseSet, weight: 60, targetWeight: 60, reps: 7, targetReps: 8, rir: 1 },
    { ...baseSet, weight: 50, targetWeight: 60, reps: 8, targetReps: 8, rir: 1 },
  ] }],
}];
assert.equal(getExerciseProgress(reducedDuringSessionHistory, bench.id).lastWeight, 50, 'A deliberate final work-set load reduction must not be hidden by the modal earlier load');
const reducedNextWorkout = generateWorkout({ ...profile, loadInventory: { barbell: [50, 60] } }, reducedDuringSessionHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(reducedNextWorkout.sets[0].weight, 50, 'Seven supported reps may retain the performed load below the nominal range');
assert(reducedNextWorkout.sets.every((set) => set.targetReps === 7));
const missedRepsHistory = [{
  id: 'missed-reps', completedAt: Date.now() - 1000,
  exercises: [{ exerciseId: bench.id, performanceCalibration: { decision: 'recalibrate-down' }, sets: Array.from({ length: 3 }, () => ({ ...baseSet, weight: 60, targetWeight: 60, reps: 5, targetReps: 8, rir: 0 })) }],
}];
const missedRepsAdjustment = generateWorkout({ ...profile, loadInventory: { barbell: [50, 60] } }, missedRepsHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(missedRepsAdjustment.sets[0].weight, 50, 'Significant repetition underperformance must use the next real lower load');
assert.equal(missedRepsAdjustment.progressionStep, 'performance-adjustment');

const saturatedChestHistory = [1, 3, 5].map((offset) => ({
  id: `saturated-chest-${offset}`,
  completedAt: Date.now() - offset * 864e5,
  exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 5 }, () => ({ ...baseSet, reps: 8, rir: 2 })) }],
}));
const maintenanceWorkout = generateWorkout(profile, saturatedChestHistory, { targets: ['chest'], duration: 25 });
assert.equal(maintenanceWorkout.exercises.length, 1, 'A valid generated workout must never be empty when compatible exercises exist');
assert.equal(maintenanceWorkout.exercises[0].sets.length, 2, 'A compound maintenance fallback must retain the minimum useful two-set dose');
assert.equal(maintenanceWorkout.engine.maintenanceMode, true, 'The engine must explicitly expose its maintenance fallback');

const customProfile = {
  ...profile,
  targetRir: 0,
  setCaps: { compound: 4, accessory: 3 },
  exerciseOverrides: { [bench.id]: { minReps: 5, maxReps: 7, maxSets: 1, targetRir: 1 } },
};
assert.deepEqual(
  Object.fromEntries(Object.entries(getExercisePrescription(customProfile, bench)).filter(([key]) => ['minReps', 'maxReps', 'maxSets', 'targetRir', 'customRir'].includes(key))),
  { minReps: 5, maxReps: 7, maxSets: 1, targetRir: 1, customRir: 1 },
  'Per-exercise limits must override the global prescription',
);
assert.deepEqual(getExercisePrescription(customProfile, bench).targetRirs, [1], 'A per-exercise RIR override must replace the complete style sequence');
assert.equal(
  getExercisePrescription({ ...profile, setCaps: { compound: 2, accessory: 1 } }, bench).maxSets,
  2,
  'The global compound set cap must apply when an exercise has no override',
);
const customWorkout = generateWorkout(customProfile, [], { targets: ['chest'], duration: 60 }).exercises[0];
assert.equal(customWorkout.sets.length, 1, 'The per-exercise set cap must be enforced');
assert.deepEqual(customWorkout.repRange, { min: 5, max: 7 }, 'The custom rep range must be stored in the workout');
assert.equal(customWorkout.targetRir, 1, 'The exercise-specific RIR must override global RIR 0');

const failureProfile = { ...profile, targetRir: 0 };
const failureWorkout = generateWorkout(failureProfile, highFatigueHistory, { targets: ['chest'], duration: 25 }).exercises[0];
assert.equal(failureWorkout.targetRir, 0, 'RIR 0 must remain available regardless of recent stimulus');
assert(failureWorkout.sets.every((set) => set.targetRir === 0), 'Every prescribed set must expose the selected RIR target');

const continuityNow = Date.now();
const pullup = exercises.find((exercise) => exercise.wgerId === 475);
const chinup = exercises.find((exercise) => exercise.wgerId === 152);
const dumbbellRow = exercises.find((exercise) => exercise.wgerId === 1463);
assert.equal(pullup.pattern, 'vertical-pull', 'Pull-ups must be explicitly classified as a vertical pull');
assert.equal(chinup.pattern, 'vertical-pull', 'Chin-ups must be explicitly classified as a vertical pull rather than a complementary movement');
assert.equal(dumbbellRow.pattern, 'horizontal-pull', 'Dumbbell rows must be explicitly classified as a horizontal pull');
const complementaryPullPreferences = Object.fromEntries(exercises.map((exercise) => [
  exercise.id,
  [pullup.id, chinup.id, dumbbellRow.id].includes(exercise.id) ? 'normal' : 'exclude',
]));
const recentVerticalPullHistory = [{
  id: 'recent-vertical-pull', completedAt: continuityNow - 2 * 864e5,
  exercises: [{ exerciseId: pullup.id, sets: Array.from({ length: 2 }, () => ({ targetReps: 8, reps: 8, targetRir: 1, rir: 1, done: true })) }],
}];
const complementaryPullWorkout = generateWorkout({
  ...focusProfile,
  equipment: ['bodyweight', 'pullup', 'dumbbells'],
  loadInventory: { dumbbells: [20] },
  preferences: complementaryPullPreferences,
}, recentVerticalPullHistory, { targets: ['back'], duration: 30, now: continuityNow });
assert.equal(exercises.find((exercise) => exercise.id === complementaryPullWorkout.exercises[0].exerciseId).pattern, 'horizontal-pull', 'A second weekly back exposure must prefer a row after a vertical pull instead of merely swapping pull-up grip');
const dumbbellFly = exercises.find((exercise) => exercise.wgerId === 238);
const recentFlyHistory = [{
  id: 'recent-fly', completedAt: continuityNow - 2 * 864e5,
  exercises: [{ exerciseId: dumbbellFly.id, sets: Array.from({ length: 3 }, () => ({
    targetReps: 10, reps: 10, targetRir: 1, rir: 1, weight: 10, done: true,
  })) }],
}];
const rotatedAccessoryWorkout = generateWorkout({
  ...focusProfile,
  equipment: ['bodyweight', 'dumbbells', 'bench'],
  loadInventory: { dumbbells: [10, 12] },
}, recentFlyHistory, { targets: ['chest'], duration: 30, now: continuityNow, variation: 612 });
assert(!rotatedAccessoryWorkout.exercises.some((item) => item.exerciseId === dumbbellFly.id), 'A fly must not repeat inside seven days when another compatible fresh accessory exists');
const continuitySeed = generateWorkout(focusProfile, [], { targets: ['chest'], duration: 30, now: continuityNow - 4 * 864e5 });
const continuityExerciseId = continuitySeed.exercises[0].exerciseId;
const continuityHistory = Array.from({ length: 3 }, (_, index) => ({
  id: `continuity-${index}`,
  completedAt: continuityNow - (3 - index) * 864e5,
  exercises: [{ exerciseId: continuityExerciseId, sets: [{ targetReps: 8, reps: 8 + index, weight: 20, rir: 2, done: true }] }],
}));
const continuity = getExerciseContinuity(continuityHistory);
const continuityPattern = exercises.find((exercise) => exercise.id === continuityExerciseId).pattern;
assert.equal(continuity[continuityPattern].exercises[continuityExerciseId].exposures, 3, 'Continuity must count each exercise exposure inside its movement-pattern pool');
const continuityWorkout = generateWorkout(focusProfile, continuityHistory, { targets: ['chest'], duration: 30, now: continuityNow });
assert(!continuityWorkout.exercises.some((item) => item.exerciseId === continuityExerciseId), 'Multifrequency must not repeat the exercise used most recently when a compatible pattern alternative exists');
assert(continuityWorkout.exercises.some((item) => getMovementFamily(exercises.find((exercise) => exercise.id === item.exerciseId)) === getMovementFamily(exercises.find((exercise) => exercise.id === continuityExerciseId))), 'Multifrequency variation must preserve the movement family while preferring a complementary pattern');
const onlyContinuityExercise = Object.fromEntries(exercises.map((exercise) => [exercise.id, exercise.id === continuityExerciseId ? 'normal' : 'exclude']));
const noAlternativeWorkout = generateWorkout({ ...focusProfile, preferences: onlyContinuityExercise }, continuityHistory, { targets: ['chest'], duration: 30, now: continuityNow });
assert(noAlternativeWorkout.exercises.some((item) => item.exerciseId === continuityExerciseId), 'The same exercise may repeat when no compatible alternative is actually available');
assert(!continuityWorkout.exercises.some((item) => 'isFocus' in item), 'Generated exercises must no longer carry Focus state');
const completedContinuityHistory = [43, 29, 15, 1].map((daysAgo, index) => ({
  id: `completed-continuity-${index}`,
  completedAt: continuityNow - daysAgo * 864e5,
  exercises: [{ exerciseId: continuityExerciseId, sets: [{ targetReps: 8, reps: 8 + index, weight: 20, rir: 2, done: true }] }],
}));
assert.equal(getExerciseContinuity(completedContinuityHistory, continuityNow)[continuityPattern].exercises[continuityExerciseId].exposures, 4, 'Four uses must remain measurable even at a two-week training cadence');
const continuityExercise = exercises.find((exercise) => exercise.id === continuityExerciseId);
const continuityBlockKey = `${continuityExercise.primary}:${continuityPattern}:${continuityExercise.sessionRole}`;
const currentBlock = getExerciseRotationBlocks(completedContinuityHistory, focusProfile, continuityNow)[continuityBlockKey];
assert(currentBlock.exerciseIds.includes(continuityExerciseId), 'Four completed exposures must leave an unexpired rotation block in place');
assert.equal(getExerciseRotationBlocks(completedContinuityHistory, focusProfile, currentBlock.endsAt)[continuityBlockKey].number, 2, 'The exercise block must rotate after eight weeks');
assert.deepEqual(getExerciseContinuity(continuityHistory, continuityNow + 40 * 864e5), {}, 'Exercise continuity must expire after a long interruption');

const adaptationNow = Date.now();
const improvingHistory = [
  { id: 'adapt-old', completedAt: adaptationNow - 20 * 864e5, exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 4 }, () => ({ ...baseSet, reps: 8, weight: 50, rir: 2 })) }] },
  { id: 'adapt-new-1', completedAt: adaptationNow - 6 * 864e5, exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 4 }, () => ({ ...baseSet, reps: 8, weight: 55, rir: 2 })) }] },
  { id: 'adapt-new-2', completedAt: adaptationNow - 5 * 864e5, exercises: [{ exerciseId: bench.id, sets: Array.from({ length: 4 }, () => ({ ...baseSet, reps: 8, weight: 55, rir: 2 })) }] },
];
const adaptationProfile = { ...profile, trainingAdaptation: { chest: { target: 8, lastEvaluatedAt: adaptationNow - 8 * 864e5 } } };
const adaptedProfile = recalibrateTrainingTargets(adaptationProfile, improvingHistory, adaptationNow);
assert.equal(adaptedProfile.trainingAdaptation.chest.target, 8, 'Improvement must confirm the current dose instead of automatically raising it');
const adaptedStatus = getMuscleTrainingStatus(adaptedProfile, improvingHistory, adaptationNow).chest;
assert.equal(adaptedStatus.desiredStimulusTarget, 8, 'Generation status must preserve the stable physiological target');
assert.equal(adaptedStatus.targetStimulus, 1, 'Generation must expose a separate operational target when observed cadence cannot deliver the desired dose');
assert.equal(recalibrateTrainingTargets(adaptedProfile, improvingHistory, adaptationNow + 864e5).trainingAdaptation.chest.target, 8, 'Adaptive volume must not reset or re-evaluate every render');

const analyticsNow = Date.now();
const analyticsHistory = [
  { id: 'previous-week', completedAt: analyticsNow - 9 * 864e5, exercises: [{ exerciseId: bench.id, isFocus: true, sets: [{ ...baseSet, weight: 60, reps: 8, rir: 2 }] }] },
  { id: 'current-week', completedAt: analyticsNow - 2 * 864e5, exercises: [{ exerciseId: bench.id, isFocus: true, sets: [{ ...baseSet, weight: 62.5, reps: 8, rir: 2 }] }] },
];
const exerciseAnalytics = getExerciseAnalytics(analyticsHistory, [bench.id], { now: analyticsNow });
assert.equal(exerciseAnalytics.week.trackedSessions, 1, 'The weekly summary must count current-week recurring exercise sessions');
assert(exerciseAnalytics.week.strengthChange > 0, 'The weekly summary must compare estimated strength with the previous week');
assert(exerciseAnalytics.week.volumeChange > 0, 'The weekly summary must compare completed training volume');
assert.deepEqual(getTrackedExerciseIds(analyticsHistory), [bench.id], 'Recurring exercise analytics must be derived from history without profile Focus state');

const editingWorkout = generateWorkout(focusProfile, [], { targets: ['chest', 'back', 'quads'], duration: 45, now: continuityNow + 1 });
const removableId = editingWorkout.exercises.at(-1)?.exerciseId;
assert(removableId, 'The generated workout must contain an exercise for edit checks');
const withoutExercise = removeExercise(editingWorkout, removableId);
assert.equal(withoutExercise.exercises.length, editingWorkout.exercises.length - 1, 'Removing an exercise must only change the current workout');
assert(!withoutExercise.exercises.some((item) => item.exerciseId === removableId), 'The removed exercise must leave the current workout');
assert.equal(withoutExercise.engine.composition.primaryMovements + withoutExercise.engine.composition.accessories, withoutExercise.exercises.length, 'Removing an exercise must rebuild composition metadata');
assert.deepEqual(withoutExercise.engine.movementFamilies, [...new Set(withoutExercise.exercises.map((item) => getMovementFamily(exercises.find((exercise) => exercise.id === item.exerciseId))).filter(Boolean))], 'Removing an exercise must rebuild movement-family metadata');
const addableExercises = getAddableExercises(withoutExercise, { ...focusProfile, equipment: allEquipment });
assert(addableExercises.length > 0, 'A regenerated workout must expose compatible exercises that can be added manually');
const withAddedExercise = addExerciseToWorkout(withoutExercise, addableExercises[0].id, { ...focusProfile, equipment: allEquipment }, []);
assert.equal(withAddedExercise.exercises.length, withoutExercise.exercises.length + 1, 'The exercise selected by the user must be appended to the regenerated workout');
assert.equal(withAddedExercise.engine.manuallyEdited, true, 'Manual workout editing must be explicit in engine metadata');
const editableSetItem = editingWorkout.exercises[0];
const editableExercise = exercises.find((exercise) => exercise.id === editableSetItem.exerciseId);
const withManualSet = addWorkoutSet(editableSetItem, focusProfile, editableExercise);
assert.equal(withManualSet.sets.length, editableSetItem.sets.length + 1, 'A manual set must be appended to the selected exercise');
assert.equal(withManualSet.sets.at(-1).done, false, 'A manually appended set must start unfinished');
assert.equal(withManualSet.sets.at(-1).rir, null, 'A manually appended set must not copy recorded effort');
const intenseIsolationItem = {
  ...editingWorkout.exercises.find((item) => exercises.find((exercise) => exercise.id === item.exerciseId)?.effortClass === 'isolation'),
  sets: Array.from({ length: 3 }, (_, index) => ({ targetRir: [2, 1, 0][index], targetReps: 10, reps: 10, done: false })),
  targetRirs: [2, 1, 0],
};
const intenseIsolationExercise = exercises.find((exercise) => exercise.id === intenseIsolationItem.exerciseId) || isolation;
const redistributedRirs = addWorkoutSet(intenseIsolationItem, { ...focusProfile, trainingStyle: 'intense' }, intenseIsolationExercise);
assert.deepEqual(redistributedRirs.sets.map((set) => set.targetRir), [2, 1, 1, 0], 'Adding a set must redistribute the complete RIR curve');
assert.deepEqual(removeWorkoutSet(redistributedRirs, { ...focusProfile, trainingStyle: 'intense' }, intenseIsolationExercise).sets.map((set) => set.targetRir), [2, 1, 0], 'Removing a set must restore the prescribed RIR curve');
assert.equal(removeWorkoutSet({ ...withManualSet, sets: withManualSet.sets.map((set, index) => index === withManualSet.sets.length - 1 ? { ...set, done: true } : set) }).sets.length, withManualSet.sets.length, 'Completed-set evidence must never be removed by the manual set control');
const fly = exercises.find((exercise) => exercise.wgerId === 238);
assert(fly && !fly.compound && fly.effortClass === 'isolation', 'A fly must remain biomechanically classified as a chest isolation');
assert.equal(isPrimaryMovement(fly), false, 'A fly must remain an accessory in workout composition');

const currentExercise = exercises.find((exercise) => exercise.id === editingWorkout.exercises[0].exerciseId);
const similarChoices = getSimilarExercises(editingWorkout, currentExercise.id, focusProfile);
assert(similarChoices.length > 1, 'The replacement picker must receive a list of compatible alternatives');
const firstBroaderReplacement = similarChoices.findIndex((exercise) => exercise.pattern !== currentExercise.pattern);
assert(firstBroaderReplacement > 0, 'Strict same-movement replacements must remain at the top of the picker');
assert(similarChoices.slice(0, firstBroaderReplacement).every((exercise) => exercise.pattern === currentExercise.pattern), 'No broad muscle alternative may outrank an exact movement replacement');
const allSimilarChoices = getSimilarExercises(editingWorkout, currentExercise.id, focusProfile, { includeVariants: true });
assert.deepEqual(allSimilarChoices, similarChoices, 'The removed essential-catalog mode must expose every compatible replacement without a hidden variants mode');
const dumbbellTriceps = exercises.find((exercise) => exercise.wgerId === 1336);
const dumbbellSkullcrusher = exercises.find((exercise) => exercise.wgerId === 245);
const dumbbellKickback = exercises.find((exercise) => exercise.wgerId === 655);
assert(dumbbellTriceps && dumbbellSkullcrusher && dumbbellKickback, 'The reviewed catalog must bundle distinct triceps alternatives');
const tricepsAlternatives = getSimilarExercises(
  { exercises: [{ exerciseId: dumbbellTriceps.id }] },
  dumbbellTriceps.id,
  { ...focusProfile, equipment: ['dumbbells', 'bench', 'bodyweight'], preferences: {}, exerciseFilters: { preferLoadedVariants: true } },
);
assert(tricepsAlternatives.some((exercise) => exercise.id === dumbbellSkullcrusher.id)
  && tricepsAlternatives.some((exercise) => exercise.id === dumbbellKickback.id), 'A dumbbell triceps exercise must expose both imaged and text-only compatible replacements');
assert(tricepsAlternatives.some((exercise) => exercise.primary !== 'triceps'
  && Number(getExerciseMuscleContributions(exercise).triceps || 0) > 0), 'The replacement picker must also offer compatible exercises that train triceps as a meaningful secondary muscle');
assert(tricepsAlternatives.findIndex((exercise) => exercise.primary !== 'triceps')
  > tricepsAlternatives.findIndex((exercise) => exercise.id === dumbbellSkullcrusher.id), 'Broader muscle alternatives must appear below the stricter recommendations');
const selectedSimilar = similarChoices[0];
const similarWorkout = replaceExercise(editingWorkout, currentExercise.id, focusProfile, [], selectedSimilar.id);
const similarExercise = exercises.find((exercise) => exercise.id === similarWorkout.exercises[0].exerciseId);
assert.equal(similarExercise.id, selectedSimilar.id, 'Replacement must use the exercise explicitly selected by the user');
assert.equal(similarExercise.pattern, currentExercise.pattern, 'Similar replacement must preserve the movement pattern when possible');
assert.equal(similarWorkout.exercises[0].sets.length, editingWorkout.exercises[0].sets.length, 'A selected replacement must preserve the safe set count of the current slot');
assert.deepEqual(rebuildWorkoutMetadata(similarWorkout).engine.composition, similarWorkout.engine.composition, 'Edited workout metadata must be stable when rebuilt');
const cappedReplacementProfile = { ...focusProfile, exerciseOverrides: { [selectedSimilar.id]: { maxSets: 1 } } };
const cappedReplacement = replaceExercise(editingWorkout, currentExercise.id, cappedReplacementProfile, [], selectedSimilar.id);
assert.equal(cappedReplacement.exercises[0].sets.length, 1, 'Replacement must respect the selected exercise set cap');

const refreshedWorkout = generateWorkout(focusProfile, [], {
  targets: editingWorkout.targetMuscles,
  duration: editingWorkout.duration,
  avoidExerciseIds: editingWorkout.exercises.map((item) => item.exerciseId),
});
const oldExercises = new Set(editingWorkout.exercises.map((item) => item.exerciseId));
assert(!refreshedWorkout.exercises.some((item) => oldExercises.has(item.exerciseId)), 'Workout refresh must avoid the previous exercises');
const completeAlternatives = generateWorkoutAlternatives({ ...focusProfile, equipment: allEquipment, duration: 60 }, [], generateWorkout({ ...focusProfile, equipment: allEquipment, duration: 60 }, [], { duration: 60, now: continuityNow + 20, variation: 20 }), { now: continuityNow + 20, seed: 21 });
assert(completeAlternatives.length > 0, 'Refresh must provide at least one genuinely different adaptive alternative when the catalog permits it');
assert(completeAlternatives.every((candidate) => candidate.engine.estimatedMinutes >= candidate.duration * .75), 'Refresh must never label a severely under-filled workout as a complete alternative');
assert(completeAlternatives.every((candidate) => candidate.engine.unavailableMovementFamilies.length === 0), 'Refresh alternatives must not bypass required adaptive movement families');
assert(completeAlternatives.every((candidate) => [...candidate.engine.movementFamilies].sort().join('|') === [...completeAlternatives[0].engine.movementFamilies].sort().join('|')), 'Every refresh alternative must preserve the same adaptive family decision');
const fitnessThirtyProfile = { ...focusProfile, goal: 'fitness', equipment: allEquipment, duration: 30, exerciseFilters: { essentialCatalog: true, preferLoadedVariants: false, excludeDirectCore: false, excludeCalves: false } };
const fitnessThirtyWorkout = generateWorkout(fitnessThirtyProfile, [], { duration: 30, now: continuityNow + 30, variation: 30 });
const fitnessThirtyAlternatives = generateWorkoutAlternatives(fitnessThirtyProfile, [], fitnessThirtyWorkout, { now: continuityNow + 30, seed: 31 });
assert(fitnessThirtyAlternatives.length > 0, 'A valid 30-minute fitness workout must expose adaptive refresh alternatives');
assert(fitnessThirtyAlternatives.every((candidate) => candidate.engine.estimatedMinutes >= fitnessThirtyWorkout.engine.estimatedMinutes * .85), 'Refresh alternatives must remain comparable to the actual current workout duration');

const excludedContinuityWorkout = generateWorkout({ ...focusProfile, preferences: { [currentExercise.id]: 'exclude' } }, continuityHistory, { targets: [currentExercise.primary], duration: 25 });
assert(!excludedContinuityWorkout.exercises.some((item) => item.exerciseId === currentExercise.id), 'Excluded exercises must not return even when continuity would otherwise prefer them');

const bodyweight = exercises.find((exercise) => exercise.loadType === 'bodyweight' && exercise.primary === 'quads' && exercise.equipment.every((item) => item === 'bodyweight'));
assert(bodyweight, 'A bodyweight-only quadriceps exercise must exist');
const bodyweightHistory = [{
  id: 'bodyweight-session',
  completedAt: Date.now() - 36e5,
  exercises: [{ exerciseId: bodyweight.id, sets: [{ targetReps: 8, reps: 20, weight: 0, rir: 0, done: true }] }],
}];
const bodyweightCapacityHistory = [
  { id: 'bodyweight-capacity-old', completedAt: Date.now() - 9 * 864e5, exercises: [{ exerciseId: bodyweight.id, sets: [{ targetReps: 10, reps: 10, weight: 0, rir: 0, done: true }] }] },
  { id: 'bodyweight-capacity-new', completedAt: Date.now() - 2 * 864e5, exercises: [{ exerciseId: bodyweight.id, sets: [{ targetReps: 10, reps: 10, weight: 0, rir: 4, done: true }] }] },
];
const bodyweightCapacityStats = getExerciseHistory(bodyweightCapacityHistory, bodyweight.id);
assert.equal(bodyweightCapacityStats.metric, 'rep-capacity', 'Bodyweight progress must be expressed as estimated repetition capacity');
assert.deepEqual(bodyweightCapacityStats.points.map((point) => point.value), [10, 14], 'Bodyweight repetition capacity must combine completed reps and recorded RIR');
assert.equal(bodyweightCapacityStats.trend, 0.4, 'Equal completed reps with more reserve must count as measurable bodyweight progress');
const bodyPreferences = Object.fromEntries(exercises.map((exercise) => [exercise.id, 'exclude']));
delete bodyPreferences[bodyweight.id];
const uncalibratedBodyWorkout = generateWorkout({ ...profile, equipment: ['bodyweight'], preferences: bodyPreferences }, [], { targets: ['quads'], duration: 25 });
assert.equal(uncalibratedBodyWorkout.exercises[0].needsInitialReps, true, 'A first-time bodyweight exercise must request a repetition calibration');
const calibratedBodyweight = calibrateBodyweightPrescription(uncalibratedBodyWorkout.exercises[0], 20);
assert.equal(calibratedBodyweight.needsInitialReps, false, 'Submitting maximum repetitions must complete bodyweight calibration');
assert.equal(calibratedBodyweight.sets[0].reps, Math.min(20 - Math.max(...calibratedBodyweight.targetRirs.map((rir, index) => rir + index)), calibratedBodyweight.repRange.max), 'Calibration must subtract target RIR and respect the exercise repetition cap');
assert(calibratedBodyweight.sets.every((set, index, sets) => index === 0 || set.reps <= sets[index - 1].reps), 'Bodyweight calibration must account for fatigue across sets');
const styleCalibratedBodyweight = calibrateBodyweightPrescription({
  ...uncalibratedBodyWorkout.exercises[0],
  targetRir: 1,
  targetRirs: [2, 2, 1],
  sets: Array.from({ length: 3 }, (_, index) => ({ ...uncalibratedBodyWorkout.exercises[0].sets[0], targetRir: [2, 2, 1][index] })),
}, 20);
assert.deepEqual(styleCalibratedBodyweight.sets.map((set) => set.reps), [17, 17, 17].map((reps) => Math.min(reps, styleCalibratedBodyweight.repRange.max)), 'Bodyweight calibration must combine each set’s own style RIR with conservative inter-set fatigue');
const weakBodyweightCalibration = calibrateBodyweightPrescription(uncalibratedBodyWorkout.exercises[0], 5);
assert.equal(weakBodyweightCalibration.sets[0].reps, 2, 'Bodyweight calibration must never prescribe more than tested maximum minus target RIR');
assert.equal(weakBodyweightCalibration.calibrationBelowRange, true, 'A capacity below the nominal range must remain visible without falsifying the prescription');
const weakCalibrationHistory = [{
  id: 'weak-bodyweight-calibration',
  completedAt: Date.now() - 1000,
  exercises: [{ ...weakBodyweightCalibration, sets: weakBodyweightCalibration.sets.map((set) => ({ ...set, rir: 2, done: true })) }],
}];
const weakNextWorkout = generateWorkout({ ...profile, equipment: ['bodyweight'], preferences: bodyPreferences }, weakCalibrationHistory, { targets: ['quads'], duration: 25 });
assert.deepEqual(weakNextWorkout.exercises[0].sets.map((set) => set.reps), Array(weakBodyweightCalibration.sets.length).fill(Math.min(...weakBodyweightCalibration.sets.map((set) => set.reps)) + 1), 'A low bodyweight calibration must progress from each completed set without jumping to the nominal minimum');
assert(Number.isInteger(weakNextWorkout.exercises[0].sets[0].reps), 'Bodyweight progression must always prescribe an integer repetition target');
const bodyWorkout = generateWorkout({ ...profile, equipment: ['bodyweight'], preferences: bodyPreferences }, bodyweightHistory, { targets: ['quads'], duration: 25 });
assert.equal(bodyWorkout.exercises[0].sets[0].reps, 8, 'Adding a bodyweight set must keep the previous rep target');
assert.equal(bodyWorkout.exercises[0].progressionReason, 'sets-added');

const goblet = exercises.find((exercise) => exercise.name === 'Dumbbell Goblet Squat');
const gobletStats = getExerciseHistory([{
  id: 'single-dumbbell-volume', completedAt: Date.now() - 1000,
  exercises: [{ exerciseId: goblet.id, sets: [{ weight: 20, reps: 10, targetReps: 10, targetRir: 2, rir: 2, done: true }] }],
}], goblet.id);
assert.equal(gobletStats.totalVolume, 200, 'A single-dumbbell movement must not double its tonnage');

const realisticEquipmentProfiles = [
  ['bodyweight'],
  ['dumbbells', 'bench'],
  ['barbell', 'bench', 'rack'],
  ['cables'],
  ['machines'],
  ['bodyweight', 'dumbbells', 'bench'],
];
for (const equipment of realisticEquipmentProfiles) {
  for (const trainingStyle of Object.keys(trainingStyles)) {
    for (const duration of [30, 45, 60]) {
      const equipmentProfile = {
        ...focusProfile,
        equipment,
        duration,
        trainingStyle,
        preferences: {},
        exerciseFilters: { preferLoadedVariants: false, excludeDirectCore: true, excludeCalves: true },
      };
      const generated = generateWorkout(equipmentProfile, [], { now: 1700000000000, variation: 3 });
      assert(generated.exercises.length >= 3, `${equipment.join('+')} ${trainingStyle} ${duration} must fill at least three compatible exercises`);
      const overview = getAdaptiveTrainingOverview(equipmentProfile, [], duration, 1700000000000);
      assert(overview.families.length >= generated.engine.movementFamilies.length, 'The urgency view must retain the complete compatible queue used by generation');
    }
  }
}

for (const goal of ['muscle', 'strength', 'fitness']) {
  for (const duration of [25, 30, 45, 60, 75]) {
    for (let variation = 0; variation < 20; variation += 1) {
      const stressProfile = {
        ...focusProfile,
        goal,
        duration,
        equipment: allEquipment,
        exerciseFilters: {
          essentialCatalog: variation % 2 === 0,
          preferLoadedVariants: variation % 3 === 0,
          excludeDirectCore: variation % 7 === 0,
          excludeCalves: variation % 11 === 0,
        },
      };
      const generated = generateWorkout(stressProfile, [], { now: 1700000000000 + variation, variation });
      const limits = getWorkoutCompositionLimits(duration);
      const generatedExercises = generated.exercises.map((item) => exercises.find((exercise) => exercise.id === item.exerciseId));
      assert(generated.exercises.length > 0 && generated.exercises.length <= limits.maxExercises, 'Stress generation must always return a bounded non-empty workout');
      assert(generated.exercises.length >= Math.min(3, limits.maxExercises), 'A compatible adaptive workout must not collapse to only two exercises');
      assert(generated.engine.composition.compounds <= limits.maxCompounds, 'Stress generation must respect compound caps');
      assert(generated.engine.composition.primaryMovements <= limits.maxCompounds, 'Stress generation must respect primary-movement caps including fly variations');
      assert(
        generatedExercises.slice(0, limits.desiredPrimaryMovements).every(isPrimaryMovement),
        'Adaptive composition must reserve the first slots for primary movements before considering accessories',
      );
      assert(generatedExercises.every((exercise) => isExerciseAllowed(exercise, stressProfile)), 'Direct accessories must still respect equipment, exclusions and filters');
      assert(generated.engine.estimatedMinutes <= duration + SESSION_TIME_TOLERANCE_MINUTES, 'Stress generation must respect the explicit scheduling tolerance');
      assert(generated.exercises.every((item) => item.sets.length > 0), 'Stress generation must never emit an exercise without sets');
      assert(generatedExercises.filter((exercise) => isPrimaryMovement(exercise) && isLowerBodyExercise(exercise)).length <= (duration <= 30 ? 1 : 2), 'Lower primary limits must not count isolations or calves');
    }
  }
}

let longitudinalProfile = {
  ...focusProfile,
  goal: 'muscle',
  split: 'adaptive',
  duration: 45,
  equipment: allEquipment,
  exerciseFilters: { essentialCatalog: true, preferLoadedVariants: true, excludeDirectCore: false, excludeCalves: false },
  trainingAdaptation: {},
};
const longitudinalHistory = [];
const familyCounts = Object.fromEntries(['push', 'pull', 'knee', 'hip'].map((family) => [family, 0]));
const simulationStart = 1700000000000;
for (let session = 0; session < 40; session += 1) {
  const now = simulationStart + session * 3 * 864e5;
  const generated = generateWorkout(longitudinalProfile, longitudinalHistory, { now, variation: session });
  generated.engine.movementFamilies.forEach((family) => { familyCounts[family] += 1; });
  const completed = {
    ...generated,
    startedAt: now,
    completedAt: now + 40 * 60_000,
    exercises: generated.exercises.map((item) => ({
      ...item,
      sets: item.sets.map((set) => ({ ...set, weight: set.weight ?? 20, reps: set.reps, rir: set.targetRir, done: true })),
    })),
  };
  longitudinalHistory.push(completed);
  longitudinalProfile = recalibrateTrainingTargets(longitudinalProfile, longitudinalHistory, completed.completedAt);
}
const structuralCounts = Object.values(familyCounts);
assert(Math.min(...structuralCounts) > 0, 'Long-term adaptive scheduling must retain every broad family while planning movements independently');
assert(Object.values(longitudinalProfile.trainingAdaptation).every((state) => state.target <= 10), 'Automatic hypertrophy volume must remain inside the conservative evidence cap');

for (const gapDays of [5, 7]) {
  const cadenceHistory = [];
  const cadenceCounts = Object.fromEntries(['push', 'pull', 'knee', 'hip'].map((family) => [family, 0]));
  const cadenceProfile = { ...longitudinalProfile, duration: 45, trainingAdaptation: {} };
  for (let session = 0; session < 40; session += 1) {
    const now = simulationStart + session * gapDays * 864e5;
    const generated = generateWorkout(cadenceProfile, cadenceHistory, { now, variation: session + gapDays * 100 });
    generated.engine.movementFamilies.forEach((family) => { cadenceCounts[family] += 1; });
    cadenceHistory.push({
      ...generated,
      startedAt: now,
      completedAt: now + 40 * 60_000,
      exercises: generated.exercises.map((item) => ({
        ...item,
        sets: item.sets.map((set) => ({ ...set, weight: set.weight ?? 20, reps: set.reps, rir: set.targetRir, done: true })),
      })),
    });
  }
  const counts = Object.values(cadenceCounts);
  assert(Math.min(...counts) > 0, `${gapDays}-day cadence must train every movement family`);
  assert(cadenceHistory.every((workout) => workout.engine.estimatedMinutes <= 45 + SESSION_TIME_TOLERANCE_MINUTES), `${gapDays}-day cadence must retain the time budget`);
}

for (const duration of [60, 75]) {
  const durationHistory = [];
  const durationCounts = Object.fromEntries(['push', 'pull', 'knee', 'hip'].map((family) => [family, 0]));
  let durationProfile = { ...longitudinalProfile, duration, trainingAdaptation: {} };
  for (let session = 0; session < 40; session += 1) {
    const now = simulationStart + session * 3 * 864e5;
    const generated = generateWorkout(durationProfile, durationHistory, { now, variation: session + duration });
    generated.engine.movementFamilies.forEach((family) => { durationCounts[family] += 1; });
    const completed = {
      ...generated,
      startedAt: now,
      completedAt: now + 40 * 60_000,
      exercises: generated.exercises.map((item) => ({
        ...item,
        sets: item.sets.map((set) => ({ ...set, weight: set.weight ?? 20, reps: set.reps, rir: set.targetRir, done: true })),
      })),
    };
    durationHistory.push(completed);
    durationProfile = recalibrateTrainingTargets(durationProfile, durationHistory, completed.completedAt);
  }
  assert(Object.values(durationCounts).every((count) => count > 0), `${duration}-minute scheduling must retain every broad movement family`);
  assert(durationHistory.every((workout) => workout.engine.estimatedMinutes <= duration + SESSION_TIME_TOLERANCE_MINUTES), `${duration}-minute scheduling must respect the time budget`);
}

console.log('Checks passed: strict state/backup, offline guides, time budgets, balanced adaptive rotation, real-load progression, bounded volume, equipment, editing and longitudinal stress.');
