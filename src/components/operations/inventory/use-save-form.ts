'use client';

import { startTransition, useActionState, type FormEvent } from 'react';
import type { InventoryActionState } from '@/app/(staff)/modules/operations/inventory-actions';

type Action = (previous: InventoryActionState, formData: FormData) => Promise<InventoryActionState>;
type State = InventoryActionState & { saved: number };

/**
 * A form that keeps what was typed when a save is refused, and clears after a good one:
 * put `saved` in the form's key. (React's own form actions clear the fields either way.)
 */
export function useSaveForm(action: Action) {
  const [state, run, pending] = useActionState(async (previous: State, formData: FormData): Promise<State> => {
    const result = await action(previous, formData);
    return { ...result, saved: previous.saved + (result.success ? 1 : 0) };
  }, { success: false, message: '', saved: 0 });
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(event.currentTarget, submitter);
    startTransition(() => run(formData));
  };
  return { state, pending, onSubmit, saved: state.saved };
}
