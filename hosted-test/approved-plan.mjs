import { validDate } from './domain.mjs';

const requireValue = condition => {
  if (!condition) throw new Error('Invalid approved-plan copy.');
};
const text = value => {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.length <= 2000);
  return value;
};
export function projectApprovedPlan(input) {
  requireValue(input && ['approved', 'partially_approved'].includes(input.status));
  requireValue(Number.isSafeInteger(input.version) && input.version > 0);
  requireValue(input.timezone === 'Atlantic/Canary');
  const week = validDate(input.week_start);
  const result = {
    version: input.version, status: input.status, week_start: week,
    timezone: input.timezone, approved_at: validDate(input.approved_at),
    approval_scope: text(input.approval_scope)
  };
  if (input.strength_guidance !== undefined) result.strength_guidance = text(input.strength_guidance);
  requireValue(Array.isArray(input.sessions) && input.sessions.length <= 100);
  result.sessions = input.sessions.filter(session => session?.status === 'approved').map(session => {
    const date = validDate(session.date);
    const offset = (Date.parse(date) - Date.parse(week)) / 86400000;
    requireValue(offset >= 0 && offset < 7);
    const copy = {
      id: text(session.id), date, activity: text(session.activity), status: 'approved',
      purpose: text(session.purpose)
    };
    if (session.planned_duration_minutes !== undefined) {
      requireValue(Number.isInteger(session.planned_duration_minutes) &&
        session.planned_duration_minutes > 0 && session.planned_duration_minutes <= 1440);
      copy.planned_duration_minutes = session.planned_duration_minutes;
    }
    if (session.optional !== undefined) {
      requireValue(typeof session.optional === 'boolean');
      copy.optional = session.optional;
    }
    if (session.intensity !== undefined) copy.intensity = { description: text(session.intensity.description) };
    if (session.exercises !== undefined) {
      requireValue(Array.isArray(session.exercises) && session.exercises.length <= 20);
      copy.exercises = session.exercises.map(text);
    }
    return copy;
  });
  requireValue(new Set(result.sessions.map(session => session.id)).size === result.sessions.length);
  return result;
}
