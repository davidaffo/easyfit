const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const bounded = (value, min, max) => Math.max(min, Math.min(max, Math.floor(value + .001)));
const same = (a, b) => Math.abs(Number(a) - Number(b)) < .001;

// One decision produces both load and repetitions. Stored strength estimates
// are analytics, not instructions. Recent comparable sessions can protect an
// established level during recalibration after an isolated poor session.
export function calculateProgression({ sets = [], recentSessions = [], decision, usesWeight, loads = [], limits, targetRirs, workingWeight, estimateMax, estimateReps }) {
  const count = targetRirs.length;
  const result = (weight, reps, step, reason) => ({
    weight, reps, targetReps: Array(count).fill(reps), step, reason,
  });
  const completed = sets.filter((set) => set.done);
  const targets = sets.map((set) => Number(set.targetReps)).filter(positive);
  const baseline = bounded(targets.length ? Math.min(...targets) : limits.minReps, 1, limits.maxReps);
  const hold = (weight, reason) => result(weight, baseline, 'hold', reason);
  if (!completed.length) return result(usesWeight ? null : 0, limits.minReps, 'start', 'no-history');

  const available = [...new Set(loads.filter(positive).map(Number))].sort((a, b) => a - b);
  let weight = usesWeight ? Number(workingWeight) : 0;
  if (usesWeight && (!positive(weight) || !available.length)) {
    return result(null, limits.minReps, 'recalibrate-load', 'missing-load');
  }
  const relevant = usesWeight ? completed.filter((set) => same(set.weight, weight)) : completed;
  const prescribedWeight = sets.map((set) => Number(set.targetWeight ?? set.weight)).find(positive);
  if (decision === 'maintain-prescription' && (!usesWeight || available.some((load) => same(load, prescribedWeight)))) {
    return hold(usesWeight ? prescribedWeight : 0, 'maintain-requested');
  }
  if (usesWeight && !available.some((load) => same(load, weight))) {
    const lower = available.filter((load) => load < weight).at(-1);
    return result(lower ?? null, baseline, lower ? 'load-adjustment' : 'recalibrate-load', 'inventory-changed');
  }

  const previousRirs = sets.map((set) => Number(set.targetRir ?? 2));
  // A changed set count changes the RIR distribution; compare the final effort
  // as well as every position when the number of sets is unchanged.
  const effortChanged = !same(previousRirs.at(-1), targetRirs.at(-1))
    || (sets.length === count && previousRirs.some((rir, index) => !same(rir, targetRirs[index])));
  const loadChanged = usesWeight && completed.some((set) => !same(set.weight, set.targetWeight ?? set.weight));
  const hasTargets = targets.length === sets.length;
  const recalibrationMin = usesWeight ? Math.min(limits.minReps, limits.recalibrationMinReps ?? 6) : 1;
  const rirOf = (set) => set.rir != null && Number.isFinite(Number(set.rir))
    ? Number(set.rir) : Number(set.targetRir ?? 2);
  const capacityAt = (load) => relevant.map((set) => {
    const rir = decision === 'recalibrate-down' ? Math.min(rirOf(set), Number(set.targetRir ?? 2)) : rirOf(set);
    // At the recorded load use the observed reps directly. Converting through
    // a strength estimate can round across formula boundaries and drop a rep.
    return usesWeight && !same(load, set.weight)
      ? estimateReps(estimateMax(Number(set.weight), Number(set.reps), rir), load)
      : Number(set.reps) + rir;
  }).filter((value) => value != null && Number.isFinite(value));
  const supportedAt = (load) => {
    const capacities = capacityAt(load);
    return capacities.length ? Math.floor(Math.min(...capacities.map((capacity, index) => (
      capacity - Number(effortChanged ? Math.max(...targetRirs) : relevant[index]?.targetRir ?? 2)
    ))) + .001) : 0;
  };

  if (effortChanged || loadChanged || !hasTargets || decision === 'recalibrate-down') {
    let supported = supportedAt(weight);
    let recentLevelProtected = false;
    if (decision === 'recalibrate-down' && !effortChanged && !loadChanged && hasTargets) {
      const comparable = recentSessions.filter((session) => session.sets.length >= count
        && session.sets.every((set) => set.done && positive(set.reps)
          && (!usesWeight || same(set.weight, weight))));
      const missedTarget = (recorded) => recorded.some((set) => !set.done
        || Number(set.reps) < Number(set.targetReps)
        || rirOf(set) < Number(set.targetRir ?? 2));
      const repeatedShortfall = comparable.length > 0 && missedTarget(sets)
        && missedTarget(comparable.at(-1).sets);
      if (!repeatedShortfall) {
        const demonstrated = comparable.map((session) => Math.floor(Math.min(...session.sets.map((set, index) => (
          Number(set.reps) + Math.min(rirOf(set), Number(set.targetRir ?? 2))
          - Number(targetRirs[Math.min(index, count - 1)] ?? limits.targetRir ?? 2)
        ))) + .001));
        const recentFloor = Math.max(0, ...demonstrated);
        recentLevelProtected = recentFloor > supported;
        supported = Math.max(supported, recentFloor);
      }
    }
    if (usesWeight && supported < recalibrationMin) {
      const lower = available.filter((load) => load < weight).reverse().find((load) => supportedAt(load) >= limits.minReps);
      if (!lower) return result(null, limits.minReps, 'recalibrate-load', 'no-supported-load');
      weight = lower;
      // Only lower the load after exhausting the rep range at the current
      // load. Restart at the minimum instead of filling the new capacity.
      supported = limits.minReps;
    }
    const step = effortChanged ? 'effort-adjustment' : loadChanged ? 'load-adjustment' : 'performance-adjustment';
    return result(weight, bounded(supported, recalibrationMin, limits.maxReps), step,
      effortChanged ? 'effort-changed' : loadChanged ? 'performed-load-changed' : recentLevelProtected ? 'recent-level-preserved' : 'recalibration');
  }

  const allRepsMet = sets.every((set) => set.done && positive(set.reps)
    && Number(set.reps) >= Number(set.targetReps)
    && (!usesWeight || same(set.weight, weight)));
  // The UI requests RIR on exercise completion. Earlier unreported RIR
  // uses the prescribed value; require at least one actual effort report.
  const effortMet = sets.every((set) => rirOf(set) >= Number(set.targetRir ?? 2))
    && sets.some((set) => set.rir != null && set.rir !== '' && Number.isFinite(Number(set.rir)));
  const bodyweightSurplus = !usesWeight && allRepsMet
    && sets.some((set) => Number(set.reps) > Number(set.targetReps));
  if (!allRepsMet || (!effortMet && !bodyweightSurplus)) return hold(weight, 'target-not-completed');
  if (count > sets.length) return hold(weight, 'sets-added');

  // A bodyweight rep surplus supports a higher target even without a
  // reported reserve. Round up to a common target using the completed reps.
  if (!usesWeight && (!effortMet || rirOf(completed.at(-1)) <= 0)) {
    if (!bodyweightSurplus) return hold(weight, 'no-reps-in-reserve');
    const average = sets.reduce((sum, set) => sum + Number(set.reps), 0) / sets.length;
    const reps = bounded(Math.ceil(average), 1, limits.maxReps);
    return reps > baseline ? result(weight, reps, 'reps', 'bodyweight-rep-surplus')
      : result(weight, reps, 'top', 'range-completed');
  }

  const atTop = sets.every((set) => Number(set.reps) >= limits.maxReps);
  if (atTop && usesWeight) {
    const next = available.find((load) => load > weight + .001);
    if (next && (next - weight) / weight <= .1 && supportedAt(next) >= limits.minReps) {
      return result(next, limits.minReps, 'load', 'range-completed');
    }
  }
  // Once every set meets reps and effort, advance the completed rep volume.
  // Using min(reps) + 1 could turn 10+12 into 11+11 (no increase), or even
  // prescribe less work. A common integer target must exceed the mean.
  const performed = sets.slice(0, count).map((set) => Number(set.reps));
  const average = performed.reduce((sum, reps) => sum + reps, 0) / performed.length;
  const reps = bounded(Math.floor(average) + 1, 1, limits.maxReps);
  const increased = reps > average;
  return result(weight, reps, increased ? 'reps' : 'top',
    increased ? 'all-sets-completed' : 'range-completed');
}
