import React, { useEffect, useState } from 'react';
import { Button, Feedback, Field } from '../ledger.jsx';
import { Dialog } from '../ui.jsx';
import { edgeApi } from '../../edge-api.js';
import { policyFormFromDevice, validatePolicy } from '../../lib/edgeEvents.js';
import { Checkbox } from './EdgeShared.jsx';

function ThresholdFields({ prefix, form, errors, update, legend, disabled }) {
  return (
    <fieldset className="enroll-group grid gap-md sm:grid-cols-3">
      <legend>{legend}</legend>
      <Field label="Match threshold" type="number" inputMode="decimal" step="0.01" min="0.3" max="0.8"
        hint="0.30–0.80. At or above this similarity, with enough margin, the outcome is Known."
        value={form[`${prefix}t_high`]} error={errors[`${prefix}t_high`]} disabled={disabled}
        onChange={(event) => update(`${prefix}t_high`, event.target.value)} />
      <Field label="Review threshold" type="number" inputMode="decimal" step="0.01" min="0" max="0.8"
        hint="Below this similarity the outcome is Unknown (no match); between the two it is Review required."
        value={form[`${prefix}t_low`]} error={errors[`${prefix}t_low`]} disabled={disabled}
        onChange={(event) => update(`${prefix}t_low`, event.target.value)} />
      <Field label="Margin" type="number" inputMode="decimal" step="0.01" min="0" max="0.3"
        hint="0.00–0.30. Minimum lead over the next most similar identity."
        value={form[`${prefix}margin`]} error={errors[`${prefix}margin`]} disabled={disabled}
        onChange={(event) => update(`${prefix}margin`, event.target.value)} />
    </fieldset>
  );
}

/** Per-camera decision policy. Client rules mirror backend PolicyUpdate. */
export default function EdgePolicyDialog({ device, onClose, onSaved }) {
  const [form, setForm] = useState(() => policyFormFromDevice(device || {}));
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!device) return;
    setForm(policyFormFromDevice(device));
    setErrors({});
    setServerError('');
  }, [device]);

  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => { if (!current[key]) return current; const copy = { ...current }; delete copy[key]; return copy; });
  };

  const save = async (event) => {
    event.preventDefault();
    setServerError('');
    const result = validatePolicy(form);
    setErrors(result.errors);
    if (!result.payload) return;
    setSaving(true);
    try {
      await edgeApi.updatePolicy(device.camera_id, result.payload);
      onSaved?.(`Policy saved for ${device.camera_name || 'the camera'}.`);
    } catch (error) {
      setServerError(error.message || 'The policy could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const formId = 'edge-policy-form';
  return (
    <Dialog
      open={Boolean(device)}
      onClose={() => { if (!saving) onClose(); }}
      title={device ? `Decision policy — ${device.camera_name || 'camera'}` : 'Decision policy'}
      size="lg"
      footer={(
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} busy={saving}>Save policy</Button>
        </>
      )}
    >
      {device && (
        <form id={formId} noValidate onSubmit={save} className="space-y-lg">
          <p className="text-body-sm text-on-surface-variant">
            Applies to every edge node on this camera. Similarity is compared against these thresholds; it is evidence, not certainty.
          </p>
          {Object.keys(errors).length > 0 && <Feedback tone="error">Correct the highlighted fields before saving.</Feedback>}
          <ThresholdFields prefix="" form={form} errors={errors} update={update} legend="Day thresholds" disabled={saving} />
          <div className="space-y-md">
            <Checkbox id="edge-policy-night" label="Use separate night thresholds"
              hint="For infrared (night mode) frames. When off, night frames use the day thresholds."
              checked={form.night_enabled} disabled={saving} onChange={(value) => update('night_enabled', value)} />
            {form.night_enabled && (
              <ThresholdFields prefix="night_" form={form} errors={errors} update={update} legend="Night thresholds" disabled={saving} />
            )}
          </div>
          <fieldset className="enroll-group grid gap-md">
            <legend>Alerts</legend>
            <Checkbox id="edge-policy-restricted" label="Restricted area"
              hint="Unknown faces on this security camera raise an alert at any time of day."
              checked={form.restricted} disabled={saving} onChange={(value) => update('restricted', value)} />
            <div className="grid gap-md sm:grid-cols-2">
              <Field label="After-hours alerts start" type="time" step="60" value={form.alert_start} error={errors.alert_start}
                hint="24-hour time, camera local time." disabled={saving} onChange={(event) => update('alert_start', event.target.value)} />
              <Field label="After-hours alerts end" type="time" step="60" value={form.alert_end} error={errors.alert_end}
                hint="May cross midnight, e.g. 22:00 to 06:00." disabled={saving} onChange={(event) => update('alert_end', event.target.value)} />
            </div>
            <Checkbox id="edge-policy-shadow" label="Shadow mode"
              hint="Logs only, no alerts, until thresholds are calibrated."
              checked={form.shadow_mode} disabled={saving} onChange={(value) => update('shadow_mode', value)} />
          </fieldset>
          {serverError && <Feedback tone="error">{serverError}</Feedback>}
        </form>
      )}
    </Dialog>
  );
}
