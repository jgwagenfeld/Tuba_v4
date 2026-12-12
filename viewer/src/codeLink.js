// The script half of Build mode's code <-> 3D link. Pure string work on
// model.py so it is testable without a DOM: the app owns the textarea, this
// owns what a line number and a run length mean.

// A plain positional literal - `builder.run(4.0)`, optionally commented. A
// computed length (`run(L / 2)`) is left to the editor rather than rewritten.
const RUN_CALL = /^(\s*[A-Za-z_][\w.]*\.run\(\s*)(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(\s*\)\s*(?:#.*)?)$/;
const BEND_CALL = /^\s*[A-Za-z_][\w.]*\.bend\(/;
const SUPPORT_CALL = /^\s*[A-Za-z_][\w.]*\.(?:add_support|support|guide|anchor|sliding|spring)\(/;
const NUM_PATTERN = "-?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";

function formatFloatLiteral(value) {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

function keywordNumericLiteral(lineText, key) {
  const code = String(lineText ?? "").replace(/#.*$/, "");
  const re = new RegExp(`(?:[(,]\\s*${key}\\s*=\\s*)(${NUM_PATTERN})(?=\\s*[,)])`);
  const match = re.exec(code);
  return match ? Number(match[1]) : null;
}

function replaceKeywordNumericLiteral(lineText, key, value) {
  const source = String(lineText ?? "");
  const commentIdx = source.indexOf("#");
  const code = commentIdx >= 0 ? source.slice(0, commentIdx) : source;
  const comment = commentIdx >= 0 ? source.slice(commentIdx) : "";
  const re = new RegExp(`([(,]\\s*${key}\\s*=\\s*)(${NUM_PATTERN})(?=\\s*[,)])`);
  const literal = formatFloatLiteral(value);
  return code.replace(re, (_m, head) => `${head}${literal}`) + comment;
}

export function runLengthLiteral(lineText) {
  const match = RUN_CALL.exec(lineText ?? "");
  return match ? Number(match[2]) : null;
}

export function withRunLength(lineText, length) {
  // Whole numbers keep a float spelling: 5 is written 5.0, like its neighbours.
  const literal = formatFloatLiteral(length);
  return lineText.replace(RUN_CALL, (_match, head, _old, tail) => `${head}${literal}${tail}`);
}

export function bendParamsLiteral(lineText) {
  if (!BEND_CALL.test(lineText ?? "")) return null;
  const radius = keywordNumericLiteral(lineText, "radius");
  const angle = keywordNumericLiteral(lineText, "angle");
  if (radius === null && angle === null) return null;
  return { radius, angle };
}

export function withBendParam(lineText, key, value) {
  if (!BEND_CALL.test(lineText ?? "") || !["radius", "angle"].includes(key)) return lineText;
  return replaceKeywordNumericLiteral(lineText, key, value);
}

export function supportFrictionLiteral(lineText) {
  if (!SUPPORT_CALL.test(lineText ?? "")) return null;
  for (const key of ["friction_coefficient", "mu"]) {
    const value = keywordNumericLiteral(lineText, key);
    if (value !== null) return { key, value };
  }
  return null;
}

export function withSupportFriction(lineText, value) {
  const found = supportFrictionLiteral(lineText);
  if (!found) return lineText;
  return replaceKeywordNumericLiteral(lineText, found.key, value);
}

export function scriptParamEditors(lineText) {
  const length = runLengthLiteral(lineText);
  if (length !== null) {
    return [{
      id: "length",
      label: "Length",
      value: length,
      unit: "m",
      focusKey: "script-link-length",
      apply: (next) => withRunLength(lineText, next)
    }];
  }
  const bend = bendParamsLiteral(lineText);
  if (bend) {
    const editors = [];
    if (bend.radius !== null) {
      editors.push({
        id: "radius",
        label: "Radius",
        value: bend.radius,
        unit: "m",
        focusKey: "script-link-radius",
        apply: (next) => withBendParam(lineText, "radius", next)
      });
    }
    if (bend.angle !== null) {
      editors.push({
        id: "angle",
        label: "Angle",
        value: bend.angle,
        unit: "°",
        focusKey: "script-link-angle",
        apply: (next) => withBendParam(lineText, "angle", next)
      });
    }
    return editors;
  }
  const friction = supportFrictionLiteral(lineText);
  if (friction) {
    return [{
      id: "friction",
      label: "Friction μ",
      value: friction.value,
      unit: "",
      focusKey: "script-link-friction",
      apply: (next) => withSupportFriction(lineText, next)
    }];
  }
  return [];
}

export function lineCount(code) {
  return (code ?? "").split("\n").length;
}

export function scriptLine(code, line) {
  return (code ?? "").split("\n")[line - 1] ?? "";
}

export function replaceScriptLine(code, line, text) {
  const lines = code.split("\n");
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return code;
  lines[line - 1] = text;
  return lines.join("\n");
}

export function lineStartOffset(code, line) {
  const lines = code.split("\n");
  let offset = 0;
  for (let index = 0; index < line - 1 && index < lines.length; index += 1) {
    offset += lines[index].length + 1;
  }
  return offset;
}

export function lineAtOffset(code, offset) {
  return code.slice(0, offset).split("\n").length;
}
