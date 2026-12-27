"use strict";
// A small shell reader. It splits a Bash command line into simple commands so the
// hooks can see `aws` inside pipes, loops, substitutions and wrappers.
// It never runs anything, and it is a guard rail rather than a sandbox: scripts,
// Makefiles and SDK calls are out of its sight.

const path = require("path");

const KEYWORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{", "coproc"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const WRAPPERS = new Set([
  "sudo", "doas", "env", "command", "exec", "builtin", "nohup", "nice", "time", "timeout", "gtimeout",
  "stdbuf", "caffeinate", "xargs", "parallel", "find", "watch", "aws-vault", "op", "doppler", "chamber",
  "npx", "pnpx", "bunx", "npm", "pnpm", "yarn", "uv", "uvx", "poetry", "pipenv", "mise", "asdf"
]);
const TOOLS = new Set(["aws", "terraform", "tofu", "cdk", "sam", "eksctl", "kubectl", "helm"]);

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;

function baseName(word) {
  const name = path.posix.basename(word.replace(/\\/g, "/")).replace(/\.exe$/i, "");
  return /^aws-cdk(@[\w.-]+)?$/.test(name) ? "cdk" : name; // npx aws-cdk@latest
}

// Index just past the `)` that closes a `$(`, `<(` or `>(` whose body starts at `start`.
function endOfParen(src, start) {
  let depth = 1;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") i++;
    else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) return src.length + 1;
      i = end;
    } else if (c === "\"") i = endOfDouble(src, i + 1) - 1;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
  }
  return src.length + 1;
}

// Index just past the closing double quote for a string whose body starts at `start`.
function endOfDouble(src, start) {
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") i++;
    else if (c === "\"") return i + 1;
    else if (c === "$" && src[i + 1] === "(") i = endOfParen(src, i + 2) - 1;
  }
  return src.length + 1;
}

function endOfBacktick(src, start) {
  for (let i = start; i < src.length; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "`") return i + 1;
  }
  return src.length + 1;
}

// Split into raw simple commands: { argv, piped }.
function split(src) {
  const out = [];
  let argv = [];
  let word = "";
  let inWord = false;
  let skipNext = false;
  let heredocNext = null;
  const heredocs = [];

  const nested = body => { for (const c of split(body)) out.push(c); };
  const endWord = () => {
    if (!inWord) return;
    if (heredocNext) { heredocs.push({ tag: word, strip: heredocNext.strip }); heredocNext = null; }
    else if (skipNext) skipNext = false;
    else argv.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = piped => {
    endWord();
    skipNext = false;
    if (argv.length) out.push({ argv, piped: Boolean(piped) });
    argv = [];
  };
  const add = text => { word += text; inWord = true; };

  const doubleQuoted = body => {
    let text = "";
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === "\\" && "$`\"\\\n".includes(body[i + 1])) { if (body[i + 1] !== "\n") text += body[i + 1]; i++; }
      else if (c === "$" && body[i + 1] === "(") {
        const end = endOfParen(body, i + 2);
        nested(body.slice(i + 2, end - 1));
        text += "$(...)";
        i = end - 1;
      } else if (c === "`") {
        const end = endOfBacktick(body, i + 1);
        nested(body.slice(i + 1, end - 1));
        text += "$(...)";
        i = end - 1;
      } else text += c;
    }
    return text;
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];

    if (c === "\\") {
      if (next === "\n") i++;
      else if (next === "\r" && src[i + 2] === "\n") i += 2;
      else if (next !== undefined) { add(next); i++; }
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) throw new Error("unclosed single quote");
      add(src.slice(i + 1, end));
      i = end;
    } else if (c === "\"") {
      const end = endOfDouble(src, i + 1);
      if (end > src.length) throw new Error("unclosed double quote");
      add(doubleQuoted(src.slice(i + 1, end - 1)));
      i = end - 1;
    } else if ((c === "$" || c === "<" || c === ">") && next === "(") {
      const end = endOfParen(src, i + 2);
      if (end > src.length) throw new Error("unclosed substitution");
      nested(src.slice(i + 2, end - 1));
      add("$(...)");
      i = end - 1;
    } else if (c === "`") {
      const end = endOfBacktick(src, i + 1);
      if (end > src.length) throw new Error("unclosed backtick");
      nested(src.slice(i + 1, end - 1));
      add("$(...)");
      i = end - 1;
    } else if (c === "#" && !inWord) {
      const end = src.indexOf("\n", i);
      i = (end === -1 ? src.length : end) - 1;
    } else if (c === "<" && next === "<" && src[i + 2] !== "<") {
      if (/^\d+$/.test(word)) { word = ""; inWord = false; }
      endWord();
      const strip = src[i + 2] === "-";
      heredocNext = { strip };
      i += strip ? 2 : 1;
    } else if (c === "<" || c === ">") {
      if (/^\d+$/.test(word)) { word = ""; inWord = false; }
      endWord();
      while ("<>&|".includes(src[i + 1]) && src[i + 1] !== undefined) i++;
      skipNext = true;
    } else if (c === "&") {
      if (next === "&") { endCommand(); i++; }
      else if (next === ">") { endWord(); while (src[i + 1] === ">") i++; skipNext = true; }
      else endCommand();
    } else if (c === "|") {
      if (next === "|") { endCommand(); i++; }
      else { if (next === "&") i++; endCommand(true); }
    } else if (c === "\n") {
      const owner = argv.length ? argv : (out.length ? out[out.length - 1].argv : []);
      endCommand();
      while (heredocs.length) {
        const { tag, strip } = heredocs.shift();
        const lines = [];
        let done = false;
        while (!done && i < src.length) {
          let end = src.indexOf("\n", i + 1);
          if (end === -1) end = src.length;
          const line = src.slice(i + 1, end);
          i = end;
          if ((strip ? line.replace(/^\t+/, "") : line).replace(/\r$/, "") === tag) done = true;
          else lines.push(line);
        }
        const body = lines.join("\n");
        if (owner.some(w => SHELLS.has(baseName(w)))) nested(body);
        else doubleQuoted(body);
      }
    } else if (c === ";" || c === "(" || c === ")") endCommand();
    else if (c === " " || c === "\t" || c === "\r") endWord();
    else add(c);
  }
  endCommand();
  return out;
}

// Resolve wrappers, inline environment, exports and nested shells.
// Returns [{ tool, args, env, piped }] in the order the shell would reach them.
function parseCommands(src, inherited = {}) {
  const result = [];
  const session = { ...inherited };

  const visit = (argvIn, piped) => {
    const argv = argvIn.slice();
    const env = {};
    while (argv.length && KEYWORDS.has(argv[0])) argv.shift();
    while (argv.length && ASSIGNMENT.test(argv[0])) {
      const [, key, value] = argv.shift().match(ASSIGNMENT);
      env[key] = value;
    }
    if (!argv.length) { Object.assign(session, env); return; }

    let name = baseName(argv[0]);
    if (name === "export" || name === "declare" || name === "typeset") {
      for (const word of argv.slice(1)) {
        const m = word.match(ASSIGNMENT);
        if (m) session[m[1]] = m[2];
      }
      result.push({ tool: name, args: argv.slice(1), env: { ...session, ...env }, piped });
      return;
    }
    if (name === "unset") { for (const key of argv.slice(1)) delete session[key]; return; }
    if (name === "eval") { nest(argv.slice(1).join(" "), env); return; }

    if (WRAPPERS.has(name)) {
      const at = argv.findIndex((w, i) => i > 0 && (TOOLS.has(baseName(w)) || SHELLS.has(baseName(w))));
      if (at === -1) {
        result.push({ tool: name, args: argv.slice(1), env: { ...session, ...env }, piped });
        return;
      }
      for (const word of argv.slice(1, at)) {
        const m = word.match(ASSIGNMENT);
        if (m) env[m[1]] = m[2];
      }
      argv.splice(0, at);
      name = baseName(argv[0]);
    }

    if (SHELLS.has(name)) {
      const at = argv.findIndex(w => /^-[a-z]*c[a-z]*$/.test(w));
      if (at !== -1 && argv[at + 1] !== undefined) nest(argv[at + 1], env);
      return;
    }
    result.push({ tool: name, args: argv.slice(1), env: { ...session, ...env }, piped });
  };

  const nest = (body, env) => { result.push(...parseCommands(body, { ...session, ...env })); };

  for (const { argv, piped } of split(src)) visit(argv, piped);
  return result;
}

module.exports = { parseCommands };
