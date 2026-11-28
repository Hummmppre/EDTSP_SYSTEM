// =============================
// EDTSP — HYBRID DATE FIELDS
// =============================
// Turns every <input type="date"> into an editable text field that still opens
// the browser's native calendar picker, so people can type a date or pick one.
// The textbox displays MM/DD/YYYY; form handlers use YYYY-MM-DD date keys.

(() => {
    "use strict";

    const DATE_PLACEHOLDER = "MM/DD/YYYY";
    const FORMAT_MESSAGE = "Enter a valid date in MM/DD/YYYY format (for example, 11/28/2026).";

    const CALENDAR_ICON =
        '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<rect x="4" y="5" width="16" height="16" rx="2" />' +
        '<path d="M8 3v4M16 3v4M4 10h16" />' +
        "</svg>";

    function pad(value) {
        return String(value).padStart(2, "0");
    }

    function keyFor(year, month, day) {
        const date = new Date(year, month - 1, day);

        if (
            date.getFullYear() !== year ||
            date.getMonth() !== month - 1 ||
            date.getDate() !== day
        ) {
            return null;
        }

        return `${year}-${pad(month)}-${pad(day)}`;
    }

    const MONTHS = [
        "january", "february", "march", "april", "may", "june",
        "july", "august", "september", "october", "november", "december"
    ];
    const validators = new WeakMap();

    // Accepts ISO (2026-11-28), month-first (11/28/2026 or 28-11-2026 style is
    // intentionally not guessed), and written months (Nov 28, 2026).
    function parse(text) {
        const raw = String(text === undefined || text === null ? "" : text).trim();

        if (!raw) return { value: "" };

        let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(raw);

        if (match) {
            const value = keyFor(
                Number(match[1]),
                Number(match[2]),
                Number(match[3])
            );

            return value ? { value } : { error: FORMAT_MESSAGE };
        }

        match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);

        if (match) {
            const value = keyFor(
                Number(match[3]),
                Number(match[1]),
                Number(match[2])
            );

            return value ? { value } : { error: FORMAT_MESSAGE };
        }

        const monthFirst = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(raw);
        const dayFirst = /^(\d{1,2})\s+([a-z]+)\.?,?\s+(\d{4})$/i.exec(raw);
        if (monthFirst || dayFirst) {
            const [, first, second, year] = monthFirst || dayFirst;
            const name = (monthFirst ? first : second).toLowerCase();
            const month = MONTHS.findIndex(month =>
                name === month || name === month.slice(0, 3) ||
                (name === "sept" && month === "september")
            ) + 1;
            const value = keyFor(Number(year), month, Number(monthFirst ? second : first));
            if (month && value) return { value };
        }

        return { error: FORMAT_MESSAGE };
    }

    function display(key) {
        if (!key) return DATE_PLACEHOLDER;
        const [year, month, day] = key.split("-");
        return `${month}/${day}/${year}`;
    }

    function parseDisplay(value) {
        if (!value || value === DATE_PLACEHOLDER) return { value: "" };
        return /^\d{2}\/\d{2}\/\d{4}$/.test(value) ? parse(value) : { error: FORMAT_MESSAGE };
    }

    const SEGMENTS = [[0, 2], [3, 5], [6, 10]];
    const MASK_PATTERN = /^[0-9M]{2}\/[0-9D]{2}\/[0-9Y]{4}$/;
    const SLOTS = [0, 1, 3, 4, 6, 7, 8, 9];

    function getValue(input) {
        return parseDisplay(input.value).value || "";
    }

    function setValue(input, value) {
        const parsed = parse(value);
        input.value = MASK_PATTERN.test(value) ? value : display(parsed.value);
        if (input.validity.customError) window.setFieldError(input, "");
    }

    function friendly(key) {
        const [year, month, day] = key.split("-").map(Number);
        const date = new Date(year, month - 1, day);

        if (Number.isNaN(date.getTime())) return key;

        return date.toLocaleDateString("en-PH", {
            year: "numeric",
            month: "short",
            day: "numeric"
        });
    }

    function boundsMessage(value, min, max) {
        if (!value) return "";

        if (min && max) {
            return value < min || value > max
                ? `Enter a date between ${friendly(min)} and ${friendly(max)}.`
                : "";
        }

        if (min && value < min) {
            return `Enter a date on or after ${friendly(min)}.`;
        }

        if (max && value > max) {
            return `Enter a date on or before ${friendly(max)}.`;
        }

        return "";
    }

    function effectiveMax(max, historical, now = new Date()) {
        if (!historical) return max;
        const today = keyFor(now.getFullYear(), now.getMonth() + 1, now.getDate());
        return max && max < today ? max : today;
    }

    function labelFor(input) {
        if (!input.id) return "date";

        const label = document.querySelector(`label[for="${input.id}"]`);

        return label ? label.textContent.replace(/\s+/g, " ").trim() : "date";
    }

    function upgrade(input) {
        if (input.dataset.dateField === "ready") return;

        input.dataset.dateField = "ready";

        const wrapper = document.createElement("div");
        wrapper.className = "date-field";

        const row = document.createElement("div");
        row.className = "date-field__row";

        input.parentNode.insertBefore(wrapper, input);
        wrapper.append(row);
        row.append(input);

        // Text keeps free typing; the hidden date input supplies the calendar.
        const initial = input.value;
        const initialDefault = input.defaultValue;
        input.type = "text";
        input.defaultValue = display(parse(initialDefault).value);
        setValue(input, initial);
        input.inputMode = "numeric";
        input.autocomplete = "off";
        input.spellcheck = false;

        input.placeholder = DATE_PLACEHOLDER;
        if (input.id) {
            const hint = document.createElement("span");
            hint.id = `${input.id}-date-format`;
            hint.hidden = true;
            hint.textContent = "Date format: two-digit month, two-digit day, four-digit year. Use slash to select the next segment.";
            wrapper.append(hint);
            const descriptions = input.getAttribute("aria-describedby");
            input.setAttribute("aria-describedby", [descriptions, hint.id].filter(Boolean).join(" "));
        }

        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "date-field__toggle";
        toggle.setAttribute("aria-label", `Open calendar for ${labelFor(input)}`);
        toggle.innerHTML = CALENDAR_ICON;

        const picker = document.createElement("input");
        picker.type = "date";
        picker.className = "date-field__picker";
        picker.tabIndex = -1;
        picker.autocomplete = "off";
        picker.setAttribute("aria-hidden", "true");

        row.append(toggle, picker);

        function showMessage(text) {
            if (!text && !input.validity.customError) return;
            window.setFieldError(input, text);
            input.setCustomValidity(text);
        }

        function maximum() {
            return effectiveMax(input.getAttribute("max") || "", input.hasAttribute("data-no-future"));
        }

        function syncPicker() {
            picker.min = input.getAttribute("min") || "";
            picker.max = maximum();
            picker.disabled = input.disabled;
            toggle.disabled = input.disabled || input.readOnly;
        }

        // Normalise typed text to YYYY-MM-DD so every page and the API keep
        // receiving the format they already handle.
        function normalise() {
            if (input.disabled || input.readOnly) return true;
            const parsed = parseDisplay(input.value);

            if (parsed.error) {
                showMessage(parsed.error);
                return false;
            }

            if (!parsed.value && input.required) {
                showMessage("Enter a date in MM/DD/YYYY format.");
                return false;
            }

            const outOfRange = boundsMessage(
                parsed.value,
                input.getAttribute("min"),
                maximum()
            );

            if (outOfRange) {
                showMessage(outOfRange);
                return false;
            }

            picker.value = parsed.value;
            showMessage("");
            return true;
        }

        function editSlots(digits, deletion) {
            const start = input.selectionStart ?? 0;
            const end = input.selectionEnd ?? start;
            const chars = [...(MASK_PATTERN.test(input.value) ? input.value : DATE_PLACEHOLDER)];
            let caret = start;
            if (start !== end) {
                for (const slot of SLOTS) {
                    if (slot >= start && slot < end) chars[slot] = DATE_PLACEHOLDER[slot];
                }
            } else if (deletion) {
                const slot = deletion === "deleteContentBackward"
                    ? SLOTS.findLast(position => position < start)
                    : SLOTS.find(position => position >= start);
                if (slot !== undefined) {
                    chars[slot] = DATE_PLACEHOLDER[slot];
                    caret = slot;
                }
            }
            if (digits) {
                const remaining = SLOTS.filter(slot => slot >= start);
                for (const [index, digit] of [...digits].entries()) {
                    if (index >= remaining.length) break;
                    chars[remaining[index]] = digit;
                    caret = remaining[index + 1] ?? DATE_PLACEHOLDER.length;
                }
            }
            input.value = chars.join("");
            input.setSelectionRange(caret, caret);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        }

        input.addEventListener("beforeinput", event => {
            if (!event.cancelable) return;
            const deletion = event.inputType?.startsWith("delete");
            if (!deletion && !event.inputType?.startsWith("insert")) return;
            event.preventDefault();
            if (deletion) editSlots("", event.inputType);
            else if (/^\d+$/.test(event.data || "")) editSlots(event.data);
        });

        input.addEventListener("paste", event => {
            event.preventDefault();
            if (input.readOnly || input.disabled) return;
            const text = event.clipboardData?.getData("text").trim();
            if (!text) return;
            if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(text)) {
                const [month, day, year] = text.split("/");
                input.setSelectionRange(0, DATE_PLACEHOLDER.length);
                editSlots(month.padStart(2, "0") + day.padStart(2, "0") + year);
            } else if (/^\d+$/.test(text)) {
                editSlots(text);
            }
        });

        let lastDisplay = input.value;
        input.addEventListener("input", () => {
            if (!MASK_PATTERN.test(input.value)) input.value = lastDisplay;
            lastDisplay = input.value;
            syncPicker();
            picker.value = getValue(input);
            showMessage("");
        });

        input.form?.addEventListener("reset", () => {
            queueMicrotask(() => {
                lastDisplay = input.value;
                picker.value = getValue(input);
                showMessage("");
            });
        });

        input.addEventListener("focus", () => {
            if (input.value === DATE_PLACEHOLDER) input.setSelectionRange(0, 2);
        });
        input.addEventListener("blur", normalise);
        input.addEventListener("change", normalise);

        input.addEventListener("keydown", event => {
            if (event.key === "Enter") normalise();
            if (event.key === "/" && !input.readOnly) {
                event.preventDefault();
                const index = input.selectionStart < 3 ? 1 : 2;
                input.setSelectionRange(...SEGMENTS[index]);
            }
        });

        toggle.addEventListener("click", () => {
            if (input.disabled || input.readOnly) return;

            syncPicker();
            const { value } = parseDisplay(input.value);
            picker.value = value && !boundsMessage(value, picker.min, picker.max) ? value : "";

            try {
                if (typeof picker.showPicker === "function") {
                    picker.showPicker();
                } else {
                    picker.click();
                }
            } catch (error) {
                picker.click();
            }
        });

        picker.addEventListener("change", () => {
            syncPicker();
            if (boundsMessage(picker.value, picker.min, picker.max)) return;
            setValue(input, picker.value);
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
        });

        validators.set(input, normalise);

        new MutationObserver(syncPicker).observe(input, {
            attributes: true,
            attributeFilter: ["min", "max", "disabled", "readonly"]
        });

        // Pages enable, disable, or re-bound date fields at runtime.
        syncPicker();
    }

    document.querySelectorAll('input[type="date"]').forEach(upgrade);

    function validate(input) {
        const normalise = validators.get(input);
        return !normalise || normalise();
    }

    // Capture on the document so validation and normalization happen before
    // the modal's submit handler, regardless of script registration order.
    // The application wizard validates on both Next and Submit itself.
    document.addEventListener("submit", event => {
        if (!event.target.matches("form.modal-form")) return;
        for (const input of event.target.elements) {
            if (!validate(input)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                input.focus();
                return;
            }
        }
    }, true);

    window.EdtspDateField = { parse, validate, effectiveMax, getValue, setValue };
})();
