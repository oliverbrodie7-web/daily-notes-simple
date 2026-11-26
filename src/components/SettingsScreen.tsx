import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { PinGate } from "../hooks/usePinGate";
import { hashPin, isValidPin } from "../lib/pin";
import { supabase } from "../lib/supabase";
import {
  DEFAULT_NAV_LABELS,
  GROUP_KEYS,
  MAX_LABEL_LENGTH,
  SCREEN_FIELD_LABELS,
  SCREEN_KEYS,
  checkNavLabels,
  sameNavLabels,
  tidyNavLabels,
  type NavLabels,
} from "../lib/navLabels";
import { LockGate } from "./LockGate";

// The daily_notes_settings table holds exactly one row whose id is always 1.
// This screen only ever reads and updates that row.
const SETTINGS_ROW_ID = 1;

const SAMPLE_NOTE = "Excellent effort today, much improved attitude on last week.";

function fillPlaceholders(text: string): string {
  return text
    .replaceAll("{parent_first_name}", "Sarah")
    .replaceAll("{student_name}", "Charlie")
    .replaceAll("{note}", SAMPLE_NOTE);
}

type SettingsScreenProps = {
  onDirtyChange: (dirty: boolean) => void;
  pinGate: PinGate;
  labels: NavLabels;
  onLabelsChange: (next: NavLabels) => void;
  // A card to scroll to once the screen is on, set by a link elsewhere.
  scrollTo?: string | null;
  onScrolled?: () => void;
};

export function SettingsScreen({
  onDirtyChange,
  pinGate,
  labels,
  onLabelsChange,
  scrollTo,
  onScrolled,
}: SettingsScreenProps) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [savedSubject, setSavedSubject] = useState("");
  const [savedBody, setSavedBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinSaved, setPinSaved] = useState(false);
  const [pinMessage, setPinMessage] = useState<string | null>(null);
  const pinSavedTimer = useRef<number | undefined>(undefined);

  // The screen names. Seeded from what the app is currently showing, so the
  // fields open on the names in use.
  const [draftLabels, setDraftLabels] = useState<NavLabels>(labels);
  const [labelsBusy, setLabelsBusy] = useState(false);
  const [labelsSaved, setLabelsSaved] = useState(false);
  const [labelsMessage, setLabelsMessage] = useState<string | null>(null);
  const labelsSavedTimer = useRef<number | undefined>(undefined);
  const labelsDirty = !sameNavLabels(tidyNavLabels(draftLabels), labels);

  // The two quick email templates and the booking link. Each loads the raw
  // column value, empty when the column is empty, the same way the email
  // template fields do. The booking link lives only in the column, never as a
  // literal in the code.
  const [qePositive, setQePositive] = useState("");
  const [qeBookchat, setQeBookchat] = useState("");
  const [qeLink, setQeLink] = useState("");
  const [savedQePositive, setSavedQePositive] = useState("");
  const [savedQeBookchat, setSavedQeBookchat] = useState("");
  const [savedQeLink, setSavedQeLink] = useState("");
  const [qeBusy, setQeBusy] = useState(false);
  const [qeSaved, setQeSaved] = useState(false);
  const [qeMessage, setQeMessage] = useState<string | null>(null);
  const qeSavedTimer = useRef<number | undefined>(undefined);
  const templateCardRef = useRef<HTMLDivElement | null>(null);
  const templateFieldRef = useRef<HTMLTextAreaElement | null>(null);
  const qeDirty =
    qePositive !== savedQePositive || qeBookchat !== savedQeBookchat || qeLink !== savedQeLink;

  const dirty = !loading && !loadFailed && (subject !== savedSubject || body !== savedBody);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("daily_notes_settings")
      .select(
        "email_subject, email_template, quick_email_positive, quick_email_bookchat, quick_email_calendly_link",
      )
      .eq("id", SETTINGS_ROW_ID)
      .single()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) {
          setLoadFailed(true);
          setLoading(false);
          return;
        }
        const rowSubject = (data.email_subject as string | null) ?? "";
        const rowBody = (data.email_template as string | null) ?? "";
        setSubject(rowSubject);
        setBody(rowBody);
        setSavedSubject(rowSubject);
        setSavedBody(rowBody);
        // The two templates and the link load straight from their columns,
        // empty when the column is empty, the same as the email template above.
        const rowPositive = (data.quick_email_positive as string | null) ?? "";
        const rowBookchat = (data.quick_email_bookchat as string | null) ?? "";
        const rowLink = (data.quick_email_calendly_link as string | null) ?? "";
        setQePositive(rowPositive);
        setSavedQePositive(rowPositive);
        setQeBookchat(rowBookchat);
        setSavedQeBookchat(rowBookchat);
        setQeLink(rowLink);
        setSavedQeLink(rowLink);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => window.clearTimeout(pinSavedTimer.current), []);
  useEffect(() => () => window.clearTimeout(labelsSavedTimer.current), []);
  useEffect(() => () => window.clearTimeout(qeSavedTimer.current), []);

  // A link elsewhere can ask for the template editor. Once the screen is on
  // and unlocked, scroll it into view and focus the field, then clear the
  // request so it does not fire again. Waits on the PIN state so a scroll
  // asked for while locked still happens the moment the screen is unlocked.
  useEffect(() => {
    if (scrollTo !== "quick-email-template") return;
    if (pinGate.state !== "unlocked") return;
    const card = templateCardRef.current;
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "start" });
    templateFieldRef.current?.focus();
    onScrolled?.();
    // Only on a new request or once the screen unlocks, never on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTo, pinGate.state]);

  // A rename made somewhere else, or the first read arriving, refreshes the
  // fields as long as nothing is part typed.
  useEffect(() => {
    if (!labelsDirty) setDraftLabels(labels);
    // Only when the stored set changes, never on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labels]);

  async function handlePinSave() {
    if (pinBusy) return;
    if (!isValidPin(newPin)) {
      setPinMessage("A PIN is exactly four digits.");
      return;
    }
    if (newPin !== confirmPin) {
      setPinMessage("The two new PINs do not match.");
      return;
    }
    setPinBusy(true);
    setPinMessage(null);
    if (pinGate.storedHash) {
      const currentHash = await hashPin(currentPin);
      if (currentHash !== pinGate.storedHash) {
        setPinMessage("That current PIN is not right.");
        setPinBusy(false);
        return;
      }
    }
    const nextHash = await hashPin(newPin);
    const { error } = await supabase
      .from("daily_notes_settings")
      .update({ manager_pin_hash: nextHash })
      .eq("id", SETTINGS_ROW_ID);
    setPinBusy(false);
    if (error) {
      setPinMessage("The change could not be saved. Please try again.");
      return;
    }
    pinGate.notePinChanged(nextHash);
    setCurrentPin("");
    setNewPin("");
    setConfirmPin("");
    setPinSaved(true);
    window.clearTimeout(pinSavedTimer.current);
    pinSavedTimer.current = window.setTimeout(() => setPinSaved(false), 2000);
  }

  function pinFieldChange(setter: (value: string) => void) {
    return (event: ChangeEvent<HTMLInputElement>) => {
      setter(event.target.value.replace(/\D/g, "").slice(0, 4));
      setPinMessage(null);
    };
  }

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange(false);
      window.clearTimeout(savedTimer.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // The body grows with the wording while never dropping under twelve lines.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [body, loading]);

  async function handleSave() {
    if (saving || !dirty) return;
    setSaving(true);
    setSaveFailed(false);
    const { error } = await supabase
      .from("daily_notes_settings")
      .update({
        email_subject: subject,
        email_template: body,
        updated_at: new Date().toISOString(),
      })
      .eq("id", SETTINGS_ROW_ID);
    if (error) {
      setSaveFailed(true);
      setSaving(false);
      return;
    }
    setSavedSubject(subject);
    setSavedBody(body);
    setSaving(false);
    setJustSaved(true);
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setJustSaved(false), 2000);
  }

  async function saveLabels(next: NavLabels, resetting: boolean) {
    if (labelsBusy) return;
    const tidy = tidyNavLabels(next);
    const problem = checkNavLabels(tidy);
    if (problem) {
      setLabelsMessage(problem.message);
      return;
    }
    setLabelsBusy(true);
    setLabelsMessage(null);
    const { error } = await supabase
      .from("daily_notes_settings")
      .update({ nav_labels: tidy, updated_at: new Date().toISOString() })
      .eq("id", SETTINGS_ROW_ID);
    setLabelsBusy(false);
    if (error) {
      setLabelsMessage("The names could not be saved. Please try again.");
      return;
    }
    setDraftLabels(tidy);
    // Straight away everywhere, with no refresh.
    onLabelsChange(tidy);
    if (!resetting) {
      setLabelsSaved(true);
      window.clearTimeout(labelsSavedTimer.current);
      labelsSavedTimer.current = window.setTimeout(() => setLabelsSaved(false), 2000);
    }
  }

  function handleResetLabels() {
    const sure = window.confirm(
      "Put every screen name back to the one the app came with? Any names you have set will be lost.",
    );
    if (!sure) return;
    void saveLabels(DEFAULT_NAV_LABELS, true);
  }

  async function handleQuickEmailTemplatesSave() {
    if (qeBusy) return;
    setQeBusy(true);
    setQeMessage(null);
    const { error } = await supabase
      .from("daily_notes_settings")
      .update({
        quick_email_positive: qePositive,
        quick_email_bookchat: qeBookchat,
        quick_email_calendly_link: qeLink,
        updated_at: new Date().toISOString(),
      })
      .eq("id", SETTINGS_ROW_ID);
    setQeBusy(false);
    if (error) {
      setQeMessage("The templates could not be saved. Please try again.");
      return;
    }
    setSavedQePositive(qePositive);
    setSavedQeBookchat(qeBookchat);
    setSavedQeLink(qeLink);
    setQeSaved(true);
    window.clearTimeout(qeSavedTimer.current);
    qeSavedTimer.current = window.setTimeout(() => setQeSaved(false), 2000);
  }

  if (pinGate.state !== "unlocked") {
    return <LockGate heading="Settings" gate={pinGate} />;
  }

  return (
    <section
      className="settings-screen"
      onPointerDownCapture={pinGate.touch}
      onKeyDownCapture={pinGate.touch}
    >
      <div className="settings-card">
        <h2 className="section-heading">Email template</h2>
        <p className="settings-sub">
          This is the wording used for the emails drafted at 11:30 pm each night.
        </p>

        {loading ? (
          <p className="settings-message">Loading the template</p>
        ) : loadFailed ? (
          <p className="settings-message" role="alert">
            The template could not be loaded. Please try again.
          </p>
        ) : (
          <>
            <label className="field-label" htmlFor="settings-subject">
              Subject
            </label>
            <input
              id="settings-subject"
              className="text-field"
              type="text"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
            <label className="field-label" htmlFor="settings-body">
              Email body
            </label>
            <textarea
              id="settings-body"
              className="text-field text-area"
              rows={12}
              ref={bodyRef}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />

            <div className="placeholder-panel">
              <p className="placeholder-line">
                <span className="placeholder-token">{"{parent_first_name}"}</span> for the parent's
                first name
              </p>
              <p className="placeholder-line">
                <span className="placeholder-token">{"{student_name}"}</span> for the student's
                first name
              </p>
              <p className="placeholder-line">
                <span className="placeholder-token">{"{note}"}</span> for the note typed about that
                student
              </p>
            </div>
            <p className="settings-note">
              Anything in curly brackets is swapped for the real details when the email is drafted.
            </p>

            <button
              type="button"
              className="primary-button settings-save"
              disabled={saving || !dirty}
              onClick={handleSave}
            >
              {saving ? "Saving..." : justSaved ? "Saved" : "Save changes"}
            </button>
            {saveFailed ? (
              <p className="settings-message" role="alert">
                The changes could not be saved. Please try again.
              </p>
            ) : null}

            <h3 className="preview-heading">Preview</h3>
            <div className="preview-panel">
              <p className="preview-subject">{fillPlaceholders(subject)}</p>
              <p className="preview-body">{fillPlaceholders(body)}</p>
            </div>
          </>
        )}
      </div>

      <div className="settings-card" ref={templateCardRef}>
        <h2 className="section-heading">Quick email templates</h2>
        <p className="settings-sub">
          The two templates offered when a quick email is drafted from a parent row.
        </p>
        {loading ? (
          <p className="settings-message">Loading the templates</p>
        ) : loadFailed ? (
          <p className="settings-message" role="alert">
            The templates could not be loaded. Please try again.
          </p>
        ) : (
          <>
            <label className="field-label" htmlFor="quick-email-positive">
              Positive template
            </label>
            <textarea
              id="quick-email-positive"
              className="text-field text-area"
              rows={6}
              ref={templateFieldRef}
              value={qePositive}
              onChange={(event) => {
                setQeMessage(null);
                setQePositive(event.target.value);
              }}
            />

            <label className="field-label" htmlFor="quick-email-bookchat">
              Book a chat template
            </label>
            <textarea
              id="quick-email-bookchat"
              className="text-field text-area"
              rows={6}
              value={qeBookchat}
              onChange={(event) => {
                setQeMessage(null);
                setQeBookchat(event.target.value);
              }}
            />

            <div className="placeholder-panel">
              <p className="placeholder-line">
                <span className="placeholder-token">{"{child}"}</span> for the student's first name
              </p>
              <p className="placeholder-line">
                <span className="placeholder-token">{"{parent}"}</span> for the parent's first name
              </p>
              <p className="placeholder-line">
                <span className="placeholder-token">{"{link}"}</span> for the booking link
              </p>
              <p className="placeholder-line">
                <span className="placeholder-token">{"[[, particularly with {topic}]]"}</span> in
                the positive template, an optional clause that drops out when no topic is entered
              </p>
            </div>

            <label className="field-label" htmlFor="quick-email-link">
              Booking link
            </label>
            <input
              id="quick-email-link"
              className="text-field"
              type="text"
              value={qeLink}
              placeholder="Paste the booking link"
              onChange={(event) => {
                setQeMessage(null);
                setQeLink(event.target.value);
              }}
            />

            <button
              type="button"
              className="primary-button settings-save"
              disabled={!qeDirty || qeBusy}
              onClick={handleQuickEmailTemplatesSave}
            >
              {qeBusy ? "Saving..." : qeSaved ? "Saved" : "Save changes"}
            </button>
            {qeMessage ? (
              <p className="settings-message" role="alert">
                {qeMessage}
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="settings-card">
        <h2 className="section-heading">Screen names</h2>
        <p className="settings-sub">
          These are the names shown in the sidebar and along the bottom on a phone.
        </p>

        <p className="names-group-head">Section headings</p>
        {GROUP_KEYS.map((key) => (
          <div key={key}>
            <label className="field-label" htmlFor={`nav-group-${key}`}>
              {DEFAULT_NAV_LABELS.groups[key]}
            </label>
            <input
              id={`nav-group-${key}`}
              className="text-field"
              type="text"
              value={draftLabels.groups[key]}
              maxLength={MAX_LABEL_LENGTH}
              onChange={(event) => {
                setLabelsMessage(null);
                setDraftLabels((current) => ({
                  ...current,
                  groups: { ...current.groups, [key]: event.target.value },
                }));
              }}
            />
          </div>
        ))}

        <p className="names-group-head">Screens</p>
        {SCREEN_KEYS.map((key) => (
          <div key={key}>
            {/* Labelled by what the screen is for, so the label does not
                change as the name is typed. */}
            <label className="field-label" htmlFor={`nav-screen-${key}`}>
              {SCREEN_FIELD_LABELS[key]}
            </label>
            <input
              id={`nav-screen-${key}`}
              className="text-field"
              type="text"
              value={draftLabels.screens[key]}
              maxLength={MAX_LABEL_LENGTH}
              onChange={(event) => {
                setLabelsMessage(null);
                setDraftLabels((current) => ({
                  ...current,
                  screens: { ...current.screens, [key]: event.target.value },
                }));
              }}
            />
          </div>
        ))}

        {labelsMessage ? (
          <p className="settings-message" role="alert">
            {labelsMessage}
          </p>
        ) : null}

        <button
          type="button"
          className="primary-button settings-save"
          disabled={!labelsDirty || labelsBusy}
          onClick={() => void saveLabels(draftLabels, false)}
        >
          {labelsBusy ? "Saving..." : labelsSaved ? "Saved" : "Save changes"}
        </button>

        <button
          type="button"
          className="names-reset"
          disabled={labelsBusy}
          onClick={handleResetLabels}
        >
          Reset to the original names
        </button>
      </div>

      <div className="settings-card">
        <h2 className="section-heading">Manager PIN</h2>
        <p className="settings-sub">
          This unlocks the Manager screen. It locks itself again after fifteen minutes.
        </p>
        {loading ? (
          <p className="settings-message">Loading</p>
        ) : loadFailed ? (
          <p className="settings-message" role="alert">
            The PIN settings could not be loaded. Please try again.
          </p>
        ) : (
          <>
            {pinGate.storedHash ? (
              <>
                <label className="field-label" htmlFor="pin-current">
                  Current PIN
                </label>
                <input
                  id="pin-current"
                  className="text-field pin-field"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={4}
                  value={currentPin}
                  onChange={pinFieldChange(setCurrentPin)}
                />
              </>
            ) : null}
            <label className="field-label" htmlFor="pin-new">
              New PIN
            </label>
            <input
              id="pin-new"
              className="text-field pin-field"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={newPin}
              onChange={pinFieldChange(setNewPin)}
            />
            <label className="field-label" htmlFor="pin-confirm">
              Confirm new PIN
            </label>
            <input
              id="pin-confirm"
              className="text-field pin-field"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={confirmPin}
              onChange={pinFieldChange(setConfirmPin)}
            />
            <button
              type="button"
              className="primary-button settings-save"
              disabled={pinBusy}
              onClick={handlePinSave}
            >
              {pinBusy
                ? "Saving..."
                : pinSaved
                  ? "Saved"
                  : pinGate.storedHash
                    ? "Change PIN"
                    : "Set PIN"}
            </button>
            {pinMessage ? (
              <p className="settings-message" role="alert">
                {pinMessage}
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
