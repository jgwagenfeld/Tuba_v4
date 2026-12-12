// Zero-dependency, HTML-safe syntax highlighting for Tuba model.py scripts and
// generated Code_Aster .comm input files. Output preserves every source
// character verbatim so an overlaid <pre> mirrors a native <textarea> pixel for
// pixel and .textContent remains byte-identical to the underlying source.

const HTML_ESCAPE = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;"
};

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"]/g, (ch) => HTML_ESCAPE[ch]);
}

const PYTHON_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break",
  "class", "continue", "def", "del", "elif", "else", "except", "finally", "for",
  "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not",
  "or", "pass", "raise", "return", "try", "while", "with", "yield"
]);

const PYTHON_BUILTINS = new Set([
  "Model", "assemble", "abs", "all", "any", "bool", "dict", "enumerate",
  "float", "int", "len", "list", "max", "min", "range", "round", "set",
  "sorted", "str", "sum", "tuple", "zip", "ValueError", "RuntimeError"
]);

// Ordered single-pass Python token grammar: comments and strings win first so
// keywords or numbers inside them are never mis-tokenized.
const PYTHON_TOKEN_RE = /(#[^\n]*)|([fFrRbBuU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(@[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|\b(0[xXoObB][0-9a-fA-F_]+|(?:\d[\d_]*\.[\d_]*|\.\d[\d_]*|\d[\d_]*)(?:[eE][-+]?\d[\d_]*)?)\b|\b([A-Za-z_]\w*)\b/g;

export function highlightPython(code) {
  const source = String(code ?? "");
  let out = "";
  let lastIndex = 0;

  PYTHON_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = PYTHON_TOKEN_RE.exec(source)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(source.slice(lastIndex, match.index));
    }
    const [full, comment, str, decorator, number, ident] = match;
    if (comment) {
      out += `<span class="tok-com">${escapeHtml(comment)}</span>`;
    } else if (str) {
      out += `<span class="tok-str">${escapeHtml(str)}</span>`;
    } else if (decorator) {
      out += `<span class="tok-dec">${escapeHtml(decorator)}</span>`;
    } else if (number) {
      out += `<span class="tok-num">${escapeHtml(number)}</span>`;
    } else if (ident) {
      const after = source.slice(match.index + full.length);
      if (PYTHON_KEYWORDS.has(ident)) {
        out += `<span class="tok-kw">${escapeHtml(ident)}</span>`;
      } else if (/^\s*\(/.test(after) || PYTHON_BUILTINS.has(ident)) {
        out += `<span class="tok-fn">${escapeHtml(ident)}</span>`;
      } else if (/^\s*=(?!=)/.test(after)) {
        out += `<span class="tok-arg">${escapeHtml(ident)}</span>`;
      } else {
        out += escapeHtml(ident);
      }
    } else {
      out += escapeHtml(full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < source.length) {
    out += escapeHtml(source.slice(lastIndex));
  }
  // A trailing newline in <pre> does not add a visible blank line unless a
  // zero-width / trailing character follows it; a trailing space would alter
  // textContent, whereas a trailing newline-safe <br> or keeping mirror sizing
  // via trailing "\n" inside the textarea is matched by appending "\u200b" only
  // in mirror mode (not .comm).
  return source.endsWith("\n") ? `${out}\u200b` : out;
}

const COMM_TOKEN_RE = /(#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b((?:\d+\.\d*|\.\d+|\d+)(?:[eEdD][-+]?\d+)?)\b|\b([A-Za-z_]\w*)\b/g;

export function highlightComm(code) {
  const source = String(code ?? "");
  let out = "";
  let lastIndex = 0;

  COMM_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = COMM_TOKEN_RE.exec(source)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(source.slice(lastIndex, match.index));
    }
    const [full, comment, str, number, ident] = match;
    if (comment) {
      out += `<span class="tok-com">${escapeHtml(comment)}</span>`;
    } else if (str) {
      out += `<span class="tok-str">${escapeHtml(str)}</span>`;
    } else if (number) {
      out += `<span class="tok-num">${escapeHtml(number)}</span>`;
    } else if (ident) {
      const after = source.slice(match.index + full.length);
      if (PYTHON_KEYWORDS.has(ident)) {
        out += `<span class="tok-kw">${escapeHtml(ident)}</span>`;
      } else if ((ident === "_F" || /^[A-Z][A-Z0-9_]{2,}$/.test(ident)) && /^\s*\(/.test(after)) {
        out += `<span class="tok-op">${escapeHtml(ident)}</span>`;
      } else if (/^[A-Z][A-Z0-9_]*$/.test(ident) && /^\s*=(?!=)/.test(after)) {
        out += `<span class="tok-arg">${escapeHtml(ident)}</span>`;
      } else if (/^\s*\(/.test(after)) {
        out += `<span class="tok-fn">${escapeHtml(ident)}</span>`;
      } else {
        out += escapeHtml(ident);
      }
    } else {
      out += escapeHtml(full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < source.length) {
    out += escapeHtml(source.slice(lastIndex));
  }
  return out;
}
