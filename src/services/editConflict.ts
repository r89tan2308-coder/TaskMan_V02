export class EditConflictError extends Error {}

// Keep remote changes to untouched fields. Identical edits in both tabs are safe.
export function mergeField<T>(original: T, draft: T, current: T): T {
  if (draft === original) return current;
  if (current !== original && current !== draft) throw new EditConflictError();
  return draft;
}
