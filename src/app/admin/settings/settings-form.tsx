'use client';

import { useActionState, useState } from 'react';
import { Button, Card, fieldClass, labelClass } from '@/components/ui';
import { saveSettingsAction } from '@/features/admin/settings-actions';
import type { SettingField, SettingsTable } from '@/features/admin/settings-fields';

export type FieldValue = SettingField & { value: string };

export function SettingsForm({ table, title, fields }: { table: SettingsTable; title: string; fields: FieldValue[] }) {
  const [state, action, pending] = useActionState(saveSettingsAction, null);
  // Controlled inputs: React resets uncontrolled fields after a form action, which would drop typed values.
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.value])));
  return (
    <Card>
      <h2 className="mb-3 font-semibold">{title}</h2>
      <form action={action} className="space-y-3">
        <input type="hidden" name="table" value={table} />
        {fields.map((f) => (
          <div key={f.key}>
            <label htmlFor={`${table}-${f.key}`} className={labelClass}>{f.label}</label>
            <input
              id={`${table}-${f.key}`} name={f.key} value={values[f.key] ?? ''} required
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              inputMode={f.kind === 'naira' ? 'decimal' : 'numeric'} className={fieldClass}
            />
          </div>
        ))}
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
        <p aria-live="polite" role={state && !state.ok ? 'alert' : undefined}
          className={`text-sm font-medium ${state?.ok ? 'text-brand' : 'text-danger'}`}>{state?.message}</p>
      </form>
    </Card>
  );
}
