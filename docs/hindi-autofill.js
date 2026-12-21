"use strict";

function createHindiAutofill(form, data) {
  const dialog = form.closest("dialog");
  const button = form.querySelector("#auto-fill-hindi");
  const status = form.querySelector("#hindi-autofill-status");
  const submit = form.querySelector('[type="submit"]');
  const pairs = new WeakMap();
  const known = new Map();
  const monthNames = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
  const hindiMonth = new Intl.DateTimeFormat("hi-IN", { month: "long", timeZone: "UTC" });
  let active;

  function fieldKind(key, input) {
    if (input === "name") return "name";
    if (input === "note") return "note";
    return key.replace(/^(birth|death|marriage)(Date|Place)$/, (_, prefix, field) => field.toLowerCase());
  }

  function sourceText(value, kind) {
    return (kind === "name" ? value.replaceAll("/", " ") : value).trim();
  }

  function lookupKey(kind, value) {
    return kind + ":" + sourceText(value, kind).normalize("NFC").replace(/\s+/g, " ").toLowerCase();
  }

  function remember(kind, english, hindi) {
    if (!english?.trim() || !hindi?.trim()) return;
    const key = lookupKey(kind, english);
    const translation = hindi.trim();
    known.set(key, !known.has(key) || known.get(key) === translation ? translation : "");
  }

  function knownHindi({ kind, text }) {
    const exact = known.get(lookupKey(kind, text));
    if (exact) return exact;
    if (kind === "name") {
      const parts = text.split(/\s+/).map(part => known.get(lookupKey("name part", part)));
      if (parts.every(Boolean)) return parts.join(" ");
    }
    if (kind === "date") {
      const match = /^(?:(\d{1,2})\s+)?(?:([A-Z]{3})\s+)?(\d{4})$/i.exec(text);
      if (!match) return "";
      const [, day, month, year] = match;
      const index = monthNames.indexOf(month?.toUpperCase());
      if ((month && index < 0) || (day && !month)) return "";
      const date = new Date(0);
      date.setUTCFullYear(Number(year), Math.max(index, 0), Number(day || 1));
      if (date.getUTCDate() !== Number(day || 1)) return "";
      return [day && hindiNumber.format(day), month && hindiMonth.format(date), hindiNumber.format(year)]
        .filter(Boolean).join(" ");
    }
    return "";
  }

  for (const record of [...data.people, ...data.families]) {
    for (const [key, english] of Object.entries(record.editor.fields)) {
      if (!key.endsWith("Hi")) remember(fieldKind(key), english, record.editor.fields[key + "Hi"]);
    }
    for (const fact of record.facts) {
      for (const field of fact.editor?.fields || []) remember(fieldKind(field.key, field.input), field.value, field.valueHi);
    }
    if (record.name && record.nameHi) {
      const english = record.name.trim().split(/\s+/);
      const hindi = record.nameHi.trim().split(/\s+/);
      if (english.length === hindi.length) english.forEach((part, i) => remember("name part", part, hindi[i]));
    }
  }

  function eligible(input) {
    return form.contains(input) && !input.matches(":disabled") && !input.closest("[hidden]");
  }

  function currentEnglish({ english }) {
    return (english.disabled ? english.placeholder : english.value).trim();
  }

  function reset(message = "") {
    active?.abort();
    active = undefined;
    button.textContent = "Auto-fill Hindi";
    submit.disabled = false;
    status.textContent = message;
  }

  button.addEventListener("click", async () => {
    if (active) return reset("Hindi auto-fill canceled.");
    const entries = [...form.elements].filter(input => pairs.has(input) && eligible(input))
      .map(hindi => {
        const pair = pairs.get(hindi);
        const englishValue = currentEnglish(pair);
        return { ...pair, hindi, englishValue, hindiValue: hindi.value, text: sourceText(englishValue, pair.kind) };
      })
      .filter(({ english, original, englishValue, hindiValue, text }) =>
        text && (!hindiValue.trim() || (!english.disabled && englishValue !== original)));
    if (!entries.length) return reset("Add or edit English, or clear a Hindi field to get a suggestion.");

    function canFill(entry) {
      return dialog.open && eligible(entry.hindi) && entry.hindi.value === entry.hindiValue &&
        currentEnglish(entry) === entry.englishValue;
    }

    let filled = 0;
    function fill(entry, value) {
      const { hindi } = entry;
      const suggestion = value.trim();
      if (suggestion && suggestion.length <= hindi.maxLength && canFill(entry)) {
        hindi.value = suggestion;
        hindi.dispatchEvent(new Event("input", { bubbles: true }));
        filled++;
        return true;
      }
      return false;
    }

    const remaining = entries.filter(entry => !fill(entry, knownHindi(entry)));
    const run = new AbortController();
    let unavailable = false;
    if (remaining.length) {
      active = run;
      button.textContent = "Cancel Hindi auto-fill";
      submit.disabled = true;
      status.textContent = "Preparing Hindi translation…";
      const api = window.Translator;
      const options = { sourceLanguage: "en", targetLanguage: "hi" };
      try {
        if (!api || await api.availability(options) === "unavailable") {
          unavailable = true;
        } else if (!run.signal.aborted) {
          const translator = await api.create({
            ...options,
            signal: run.signal,
            monitor(download) {
              download.addEventListener("downloadprogress", event => {
                if (!run.signal.aborted && event.loaded < event.total) {
                  status.textContent = "Downloading the Hindi translation model…";
                }
              });
            }
          });
          if (!run.signal.aborted) status.textContent = "Translating into Hindi…";
          for (const entry of remaining) {
            if (run.signal.aborted || !dialog.open) break;
            if (!canFill(entry)) continue;
            const suggestion = await translator.translate(entry.text, { signal: run.signal }).catch(() => "");
            if (!run.signal.aborted && /\p{Script=Devanagari}/u.test(suggestion)) fill(entry, suggestion);
          }
        }
      } catch {
        unavailable = true;
      }
    }
    if (run.signal.aborted || !dialog.open) return;
    const summary = filled === 1 ? "Filled 1 Hindi field. Review the suggestion." :
      filled ? `Filled ${filled} Hindi fields. Review the suggestions.` : "";
    const fallback = unavailable ? "Translation for new text is unavailable in this browser. Enter the remaining Hindi manually." :
      filled < entries.length ? "Enter any remaining Hindi manually or try again." : "";
    reset([summary, fallback].filter(Boolean).join(" "));
  });

  dialog.addEventListener("close", () => { if (!dialog.open) reset(); });
  return {
    pair(english, hindi, key, input, original = english.value) {
      pairs.set(hindi, { english, kind: fieldKind(key, input), original: original.trim() });
    },
    reset
  };
}
