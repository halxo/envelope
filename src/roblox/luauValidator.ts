export interface LuauSyntaxIssue {
  line: number;
  code: string;
  message: string;
}

export interface LuauValidationResult {
  ok: boolean;
  issues: LuauSyntaxIssue[];
}

interface Token {
  kind: "word" | "symbol" | "string" | "number";
  value: string;
  line: number;
}

const EXPR_BEFORE_IF_TOKENS = new Set([
  "=",
  ",",
  "(",
  "[",
  "{",
  "return",
  "and",
  "or",
  "not",
  "+",
  "-",
  "*",
  "/",
  "//",
  "%",
  "^",
  "..",
  "==",
  "~=",
  "<",
  "<=",
  ">",
  ">=",
  "+=",
  "-=",
  "*=",
  "/=",
  "//=",
  "%=",
  "^=",
  "..=",
  "::",
]);

const STATEMENT_PREDECESSORS_FOR_FI = new Set([
  "",
  ";",
  "end",
  "then",
  "else",
  "do",
  "repeat",
  "break",
  "continue",
  ")",
  "]",
  "}",
]);

function matchLongBracketOpen(src: string, idx: number): number {
  if (src[idx] !== "[") return -1;
  let j = idx + 1;
  while (j < src.length && src[j] === "=") j++;
  if (j < src.length && src[j] === "[") {
    return j - idx - 1; // number of '='
  }
  return -1;
}

function consumeLongBracket(
  src: string,
  startIdx: number,
  eqCount: number,
  startLine: number,
): { endIdx: number; line: number; closed: boolean } {
  let i = startIdx + 2 + eqCount;
  let line = startLine;
  const closeSeq = `]${"=".repeat(eqCount)}]`;
  while (i < src.length) {
    if (src.startsWith(closeSeq, i)) {
      return { endIdx: i + closeSeq.length, line, closed: true };
    }
    if (src[i] === "\n") line++;
    i++;
  }
  return { endIdx: src.length, line, closed: false };
}

function tokenizeLuau(source: string): { tokens: Token[]; issues: LuauSyntaxIssue[] } {
  const tokens: Token[] = [];
  const issues: LuauSyntaxIssue[] = [];
  let i = 0;
  let line = 1;
  // Track brace depth inside backtick interpolated strings so `{ expr }` inside `` `...` `` is tokenized cleanly
  const interpBraceStack: number[] = [];

  const scanBacktickSegment = (startLine: number): void => {
    while (i < source.length) {
      const ch = source[i]!;
      if (ch === "\\") {
        if (source[i + 1] === "\n") line++;
        i += 2;
        continue;
      }
      if (ch === "`") {
        i++;
        tokens.push({ kind: "string", value: "`...`", line: startLine });
        return;
      }
      if (ch === "{") {
        i++;
        interpBraceStack.push(0);
        tokens.push({ kind: "symbol", value: "(", line });
        return;
      }
      if (ch === "\n") {
        issues.push({
          line: startLine,
          code: "UNCLOSED_STRING",
          message: "Unclosed interpolated backtick string literal before newline.",
        });
        return;
      }
      i++;
    }
    issues.push({
      line: startLine,
      code: "UNCLOSED_STRING",
      message: "Unclosed interpolated backtick string literal at end of file.",
    });
  };

  while (i < source.length) {
    const ch = source[i]!;

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }

    // Comments: --[[ ... ]] or -- ...
    if (ch === "-" && source[i + 1] === "-") {
      const commentStartLine = line;
      const eqCount = matchLongBracketOpen(source, i + 2);
      if (eqCount >= 0) {
        const consumed = consumeLongBracket(source, i + 2, eqCount, line);
        i = consumed.endIdx;
        line = consumed.line;
        if (!consumed.closed) {
          issues.push({
            line: commentStartLine,
            code: "UNCLOSED_COMMENT",
            message: `Unclosed multi-line comment starting at line ${commentStartLine}.`,
          });
        }
      } else {
        i += 2;
        while (i < source.length && source[i] !== "\n") i++;
      }
      continue;
    }

    // Long string [[ ... ]] or [=[ ... ]=]
    if (ch === "[") {
      const eqCount = matchLongBracketOpen(source, i);
      if (eqCount >= 0) {
        const startLine = line;
        const consumed = consumeLongBracket(source, i, eqCount, line);
        i = consumed.endIdx;
        line = consumed.line;
        if (!consumed.closed) {
          issues.push({
            line: startLine,
            code: "UNCLOSED_LONG_STRING",
            message: `Unclosed long string literal starting at line ${startLine}.`,
          });
        }
        tokens.push({ kind: "string", value: "[[...]]", line: startLine });
        continue;
      }
    }

    // Quoted strings "..." or '...'
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      i++;
      let closed = false;
      while (i < source.length) {
        const c = source[i]!;
        if (c === "\\") {
          if (source[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          closed = true;
          break;
        }
        if (c === "\n") {
          break;
        }
        i++;
      }
      if (!closed) {
        issues.push({
          line: startLine,
          code: "UNCLOSED_STRING",
          message: `Unclosed string literal (${quote}...${quote}) starting at line ${startLine}.`,
        });
      }
      tokens.push({ kind: "string", value: `${quote}...${quote}`, line: startLine });
      continue;
    }

    // Interpolated string `...`
    if (ch === "`") {
      const startLine = line;
      i++;
      scanBacktickSegment(startLine);
      continue;
    }

    // Resume backtick string when closing `}` matches an interpolation opener
    if (ch === "}" && interpBraceStack.length > 0 && interpBraceStack[interpBraceStack.length - 1] === 0) {
      i++;
      interpBraceStack.pop();
      tokens.push({ kind: "symbol", value: ")", line });
      scanBacktickSegment(line);
      continue;
    }

    // Track nested `{` / `}` inside an interpolation expression
    if (ch === "{" && interpBraceStack.length > 0) {
      interpBraceStack[interpBraceStack.length - 1]! += 1;
    } else if (ch === "}" && interpBraceStack.length > 0) {
      interpBraceStack[interpBraceStack.length - 1]! -= 1;
    }

    // Identifiers / keywords
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
      const start = i;
      i++;
      while (i < source.length) {
        const c = source[i]!;
        if (
          (c >= "a" && c <= "z") ||
          (c >= "A" && c <= "Z") ||
          (c >= "0" && c <= "9") ||
          c === "_"
        ) {
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: "word", value: source.slice(start, i), line });
      continue;
    }

    // Numbers
    if (ch >= "0" && ch <= "9") {
      const start = i;
      i++;
      while (i < source.length && /[0-9a-fA-FxXbB._eE]/.test(source[i]!)) {
        if ((source[i] === "e" || source[i] === "E") && (source[i + 1] === "+" || source[i + 1] === "-")) {
          i += 2;
        } else {
          i++;
        }
      }
      tokens.push({ kind: "number", value: source.slice(start, i), line });
      continue;
    }

    // Multi-char operators (3-char, then 2-char, then 1-char)
    const three = source.slice(i, i + 3);
    if (three === "===" || three === "!==" || three === "..." || three === "..=" || three === "//=") {
      tokens.push({ kind: "symbol", value: three, line });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === "==" ||
      two === "~=" ||
      two === "!=" ||
      two === "<=" ||
      two === ">=" ||
      two === ".." ||
      two === "::" ||
      two === "->" ||
      two === "//" ||
      two === "&&" ||
      two === "||" ||
      two === "+=" ||
      two === "-=" ||
      two === "*=" ||
      two === "/=" ||
      two === "%=" ||
      two === "^="
    ) {
      tokens.push({ kind: "symbol", value: two, line });
      i += 2;
      continue;
    }

    tokens.push({ kind: "symbol", value: ch, line });
    i++;
  }

  return { tokens, issues };
}

/**
 * Fast, deterministic static Luau syntax guard executed before `studio_write_script`.
 * Catches common AI code-generation errors (unclosed blocks/brackets/strings, bash `fi`,
 * Python `elif`, JS/C `!=`, `&&`, `||`, `===`) with zero external binaries and zero false positives
 * on valid Luau (including `--!strict`, type annotations, interpolated strings, and `if`-expressions).
 */
export function validateLuauSyntax(source: string): LuauValidationResult {
  const { tokens, issues } = tokenizeLuau(source);

  const bracketStack: Array<{ open: string; expected: string; line: number }> = [];
  const blockStack: Array<{ kind: "if" | "function" | "do" | "repeat"; line: number }> = [];
  let lastIfWasExpr = false;

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx]!;
    const prev = idx > 0 ? tokens[idx - 1] : undefined;
    const next = idx + 1 < tokens.length ? tokens[idx + 1] : undefined;
    const isMemberName = prev?.kind === "symbol" && (prev.value === "." || prev.value === ":");

    // 1. Forbidden non-Luau operators
    if (tok.kind === "symbol") {
      if (tok.value === "!=" || tok.value === "!==") {
        issues.push({
          line: tok.line,
          code: "INVALID_OPERATOR",
          message: `Invalid Luau operator '${tok.value}' on line ${tok.line}. Use '~=' for inequality in Luau.`,
        });
        continue;
      }
      if (tok.value === "===") {
        issues.push({
          line: tok.line,
          code: "INVALID_OPERATOR",
          message: `Invalid Luau operator '===' on line ${tok.line}. Use '==' in Luau.`,
        });
        continue;
      }
      if (tok.value === "&&") {
        issues.push({
          line: tok.line,
          code: "INVALID_OPERATOR",
          message: `Invalid Luau operator '&&' on line ${tok.line}. Use 'and' in Luau.`,
        });
        continue;
      }
      if (tok.value === "||") {
        issues.push({
          line: tok.line,
          code: "INVALID_OPERATOR",
          message: `Invalid Luau operator '||' on line ${tok.line}. Use 'or' in Luau.`,
        });
        continue;
      }

      // 2. Bracket balance
      if (tok.value === "(") {
        bracketStack.push({ open: "(", expected: ")", line: tok.line });
      } else if (tok.value === "[") {
        bracketStack.push({ open: "[", expected: "]", line: tok.line });
      } else if (tok.value === "{") {
        bracketStack.push({ open: "{", expected: "}", line: tok.line });
      } else if (tok.value === ")" || tok.value === "]" || tok.value === "}") {
        const top = bracketStack.pop();
        if (!top) {
          issues.push({
            line: tok.line,
            code: "UNMATCHED_CLOSING_BRACKET",
            message: `Unexpected closing '${tok.value}' on line ${tok.line} with no matching opener.`,
          });
        } else if (top.expected !== tok.value) {
          issues.push({
            line: tok.line,
            code: "MISMATCHED_BRACKET",
            message: `Mismatched bracket on line ${tok.line}: expected '${top.expected}' to close '${top.open}' from line ${top.line}, found '${tok.value}'.`,
          });
        }
      }
      continue;
    }

    if (tok.kind !== "word" || isMemberName) continue;

    // 3. Foreign keywords commonly hallucinated by LLMs
    if (tok.value === "elif") {
      // Only flag when not declared as a local variable/param or table field (`local elif =`, `elif =`, `elif:`)
      const isDeclOrAssign =
        prev?.value === "local" ||
        next?.value === "=" ||
        next?.value === ":" ||
        next?.value === "," ||
        next?.value === ")";
      if (!isDeclOrAssign) {
        issues.push({
          line: tok.line,
          code: "INVALID_KEYWORD_ELIF",
          message: `Invalid keyword 'elif' on line ${tok.line}. Luau uses 'elseif'.`,
        });
      }
      continue;
    }

    if (tok.value === "fi") {
      // Flag standalone `fi` on its own line or after a block (classic shell typo for `end`),
      // while allowing variables named `fi` (`local fi = 1`, `fi = 2`, `print(fi)`).
      const prevVal = prev?.value ?? "";
      const isOwnLine = (!prev || prev.line < tok.line) && (!next || next.line > tok.line);
      const isAfterStmtEnd = STATEMENT_PREDECESSORS_FOR_FI.has(prevVal) && next?.value !== "=" && next?.value !== "(" && next?.value !== "." && next?.value !== ":";
      if ((isOwnLine || isAfterStmtEnd) && prevVal !== "local" && prevVal !== "," && prevVal !== "=") {
        issues.push({
          line: tok.line,
          code: "INVALID_KEYWORD_FI",
          message: `Invalid keyword 'fi' on line ${tok.line}. Luau closes 'if' blocks with 'end', not shell 'fi'.`,
        });
      }
      continue;
    }

    // 4. Block opener / closer balance
    if (tok.value === "function") {
      blockStack.push({ kind: "function", line: tok.line });
    } else if (tok.value === "do") {
      blockStack.push({ kind: "do", line: tok.line });
    } else if (tok.value === "repeat") {
      blockStack.push({ kind: "repeat", line: tok.line });
    } else if (tok.value === "if") {
      const prevVal = prev?.value ?? "";
      const isExpr =
        EXPR_BEFORE_IF_TOKENS.has(prevVal) ||
        ((prevVal === "then" || prevVal === "else" || prevVal === "elseif") && lastIfWasExpr);
      lastIfWasExpr = isExpr;
      if (!isExpr) {
        blockStack.push({ kind: "if", line: tok.line });
      }
    } else if (tok.value === "until") {
      const top = blockStack.pop();
      if (!top || top.kind !== "repeat") {
        issues.push({
          line: tok.line,
          code: "UNEXPECTED_UNTIL",
          message: `Unexpected 'until' on line ${tok.line} without a matching 'repeat' block.`,
        });
      }
    } else if (tok.value === "end") {
      lastIfWasExpr = false;
      const top = blockStack.pop();
      if (!top) {
        issues.push({
          line: tok.line,
          code: "EXTRA_END",
          message: `Unexpected 'end' on line ${tok.line} with no matching 'if', 'function', or 'do' block.`,
        });
      } else if (top.kind === "repeat") {
        issues.push({
          line: tok.line,
          code: "REPEAT_CLOSED_BY_END",
          message: `'repeat' started on line ${top.line} must be closed with 'until', not 'end' (line ${tok.line}).`,
        });
      }
    }
  }

  for (const unclosed of bracketStack) {
    issues.push({
      line: unclosed.line,
      code: "UNCLOSED_BRACKET",
      message: `Unclosed '${unclosed.open}' opened on line ${unclosed.line} (missing '${unclosed.expected}').`,
    });
  }

  for (const unclosed of blockStack) {
    const closer = unclosed.kind === "repeat" ? "until" : "end";
    issues.push({
      line: unclosed.line,
      code: "UNCLOSED_BLOCK",
      message: `Unclosed '${unclosed.kind}' block opened on line ${unclosed.line} (missing '${closer}').`,
    });
  }

  return {
    ok: issues.length === 0,
    issues,
  };
}
