export const LECTURE_MAXIMUMS = Object.freeze({
  quiz1: 2.5, quiz2: 2.5, quiz3: 2.5, quiz4: 2.5,
  assignment1: 3, assignment2: 3, assignment3: 3, assignment4: 3,
  mid: 25, final: 50,
});

export const LAB_MAXIMUMS = Object.freeze({
  ...Object.fromEntries(Array.from({ length: 16 }, (_, index) => [`task${String(index + 1).padStart(2, '0')}`, 1.5625])),
  lab_paper: 25,
  viva: 50,
});

export function maximumFor(deliveryType, componentCode) {
  return (deliveryType === 'lab' ? LAB_MAXIMUMS : LECTURE_MAXIMUMS)[componentCode] ?? null;
}

export function validateScore(deliveryType, componentCode, input) {
  const score = Number(input);
  const maximum = maximumFor(deliveryType, componentCode);
  if (maximum === null || !Number.isFinite(score) || score < 0 || score > maximum) return { error: 'Score is outside the allowed maximum.' };
  return { score, maximum };
}

export function teacherCanEdit(editableUntil, now = new Date()) {
  return !editableUntil || new Date(editableUntil).getTime() > now.getTime();
}

export function administratorCanCorrect(editableUntil, now = new Date()) {
  return !!editableUntil && new Date(editableUntil).getTime() <= now.getTime();
}
