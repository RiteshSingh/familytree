"use strict";

const hindiNumber = new Intl.NumberFormat("hi-IN-u-nu-deva", { useGrouping: false });

function bilingualText(english, hindi) {
  return hindi ? english + " | " + hindi : english;
}

function showBilingual(element, english, hindi, separator = " | ") {
  element.textContent = english;
  if (hindi) {
    const translation = document.createElement("span");
    translation.lang = "hi";
    translation.textContent = hindi;
    element.append(separator, translation);
  }
  return element;
}
