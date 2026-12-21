"use strict";

const recordProposalComparisons = (() => {
  const personFields = {
    name: "Name", sex: "Sex", email: "Email", birthDate: "Birth date", birthPlace: "Birth place",
    deathDate: "Death date", deathPlace: "Death place"
  };
  const familyFields = { marriageDate: "Marriage date", marriagePlace: "Marriage place" };
  const sexChoices = new Map([["", "Not recorded"], ["F", "Female"], ["M", "Male"], ["U", "Unknown"], ["X", "Intersex"]]);
  const hindiKey = key => key.endsWith("Hi");
  const sharedField = key => key === "sex" || key === "email";

  function pairedFields(definitions) {
    return definitions.flatMap(field => field.valueHi === undefined ? [field] : [
      { ...field, label: field.label + " (English)" },
      { ...field, key: field.key + "Hi", label: field.label + " (Hindi)",
        input: field.input === "note" ? "note" : "text", value: field.valueHi }
    ]);
  }

  function editableFields(labels, stored) {
    return pairedFields(Object.entries(labels).map(([key, label]) => ({
      key, label, input: key === "name" || key === "sex" ? key : "text",
      value: stored[key] || "",
      valueHi: sharedField(key) ? undefined : stored[key + "Hi"] || ""
    })));
  }

  function compareFields(definitions, values, note = "", noteHi = "") {
    const comparisons = [];
    for (const { key, label, input: type, value } of definitions) {
      if (!Object.hasOwn(values, key)) continue;
      const oldValue = value.trim();
      const newValue = values[key];
      if (oldValue !== newValue) comparisons.push({ label, oldValue, newValue, type, lang: hindiKey(key) ? "hi" : "" });
    }
    if (note) comparisons.push({ label: "New note (English)", oldValue: "", newValue: note });
    if (noteHi) comparisons.push({ label: "New note (Hindi)", oldValue: "", newValue: noteHi, lang: "hi" });
    return comparisons;
  }

  function comparisonText(value, type) {
    return (type === "sex" && sexChoices.get(value)) || value || "Not recorded";
  }

  function issueText(text) {
    return text.replace(/[&<>|\\`*_~\[\]@#:$]/g, character => `&#${character.charCodeAt(0)};`)
      .replace(/\r\n?|\n/g, "<br>");
  }

  function summaryLines(entries, includeTitles = entries.length > 1) {
    if (!includeTitles && !entries[0].comparisons.length) return [];
    return ["### Proposed changes", ...entries.flatMap(({ title, comparisons }, index) => {
      const lines = includeTitles ? ["", `#### ${index + 1}. ${issueText(title)}`] : [];
      if (comparisons.length) {
        lines.push("", "| Field | Old value | New value |", "| --- | --- | --- |");
        for (const { label, oldValue, newValue, type } of comparisons) {
          const cells = [label, comparisonText(oldValue, type), comparisonText(newValue, type)].map(issueText);
          lines.push(`| ${cells.join(" | ")} |`);
        }
      }
      return lines;
    })];
  }

  return { personFields, familyFields, sexChoices, hindiKey, sharedField, pairedFields, editableFields,
    compareFields, comparisonText, summaryLines };
})();

if (typeof module !== "undefined") module.exports = recordProposalComparisons;
