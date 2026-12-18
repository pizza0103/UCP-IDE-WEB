// 소스 글자를 검사하는 시험용 도우미.
// 코드를 Prettier로 줄바꿈·띄어쓰기 정리한 뒤에도 시험이 "같은 코드인지"를 계속 확인하도록,
// 따옴표 문자열·템플릿 글자·주석·정규식은 그대로 두고 그 밖의 줄바꿈·띄어쓰기만 지운 글자를 돌려준다.
// 자바스크립트에서 이런 띄어쓰기는 동작에 영향이 없으므로 시험의 의미는 바뀌지 않는다.
const WORD = /[A-Za-z0-9_$]/;
const REGEX_BEFORE = '(,=:[!&|?{};+-*%<>~^';

export function compactCode(text) {
  return compactFrom(text, 0, false)[0];
}

// Compacts code from position i. Inside a template ${...} it stops at the matching }.
function compactFrom(text, i, untilBrace) {
  let out = '';
  let depth = 0;
  const lastCode = () => out.trimEnd().slice(-1);
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (untilBrace && c === '}' && depth === 0) return [out, i];
    if (c === '{') depth++;
    if (c === '}') depth--;
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '`') {
      // template: text copied as is, each ${...} compacted as code
      out += c;
      i++;
      while (i < text.length && text[i] !== '`') {
        if (text[i] === '\\') {
          out += text.slice(i, i + 2);
          i += 2;
        } else if (text[i] === '$' && text[i + 1] === '{') {
          const [inner, end] = compactFrom(text, i + 2, true);
          out += '${' + inner + '}';
          i = end + 1;
        } else out += text[i++];
      }
      out += '`';
      i++;
    } else if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      out += text.slice(i, end < 0 ? text.length : end) + '\n';
      i = end < 0 ? text.length : end + 1;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      out += text.slice(i, end < 0 ? text.length : end + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '/' && (out.trim() === '' || REGEX_BEFORE.includes(lastCode()) || /\b(return|typeof)$/.test(out.trimEnd()))) {
      // regular expression literal: copy up to the closing slash outside [...]
      let j = i + 1;
      let inClass = false;
      while (j < text.length && (text[j] !== '/' || inClass) && text[j] !== '\n') {
        if (text[j] === '\\') j++;
        else if (text[j] === '[') inClass = true;
        else if (text[j] === ']') inClass = false;
        j++;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (/\s/.test(c)) {
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j++;
      // keep one space only between two word characters (e.g. "const x", "return a")
      // and after `from` in imports (`from './x.js'`), as the original one-line code was written
      if ((WORD.test(out.slice(-1)) && WORD.test(text[j] ?? '')) || (/\bfrom$/.test(out) && /['"]/.test(text[j] ?? ''))) out += ' ';
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return [out, i];
}

const CLASSIC_SCRIPTS = /shell\.js$/; // not formatted, kept in its own layout

// text: file contents, path: its name or URL. Only formatted JavaScript files are compacted.
export function codeText(text, path) {
  const name = String(path);
  return /\.m?js$/.test(name) && !CLASSIC_SCRIPTS.test(name) ? compactCode(text) : text;
}
