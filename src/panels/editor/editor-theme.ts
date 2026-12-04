// How the editor's CodeMirror surface looks. Every size, font and color is a
// named value from editor-tokens.css; nothing is spelled out here.

import { EditorView } from "@codemirror/view";

const live = (rest: string) => `&.exo-mode-live ${rest}, &.exo-mode-reading ${rest}`;

export const editorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      color: "var(--ed-color-text)",
      backgroundColor: "var(--ed-bg)",
      fontSize: "var(--ed-font-size)",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: "var(--ed-font-body)",
      lineHeight: "var(--ed-line-height)",
      overflow: "auto",
    },
    "&.exo-mode-source .cm-scroller": { fontFamily: "var(--ed-font-mono)" },
    ".cm-content": { caretColor: "var(--ed-color-caret)", padding: "16px 20px" },
    [live(".cm-content")]: { maxWidth: "var(--ed-line-length)", margin: "0 auto" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ed-color-caret)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "var(--ed-color-selection)",
    },

    // quiet markers, wherever they stay visible
    ".cm-md-markup": { color: "var(--ed-color-markup)" },

    // headings: bold and bright everywhere, sized only where the text is drawn
    ".cm-md-h": { fontWeight: "700", color: "var(--ed-color-heading)" },
    [live(".cm-md-h")]: { paddingTop: "var(--ed-block-gap)" },
    [live(".cm-md-h1")]: { fontSize: "var(--ed-h1-size)" },
    [live(".cm-md-h2")]: { fontSize: "var(--ed-h2-size)" },
    [live(".cm-md-h3")]: { fontSize: "var(--ed-h3-size)" },
    [live(".cm-md-h4")]: { fontSize: "var(--ed-h4-size)" },
    [live(".cm-md-h5")]: { fontSize: "var(--ed-h5-size)" },
    [live(".cm-md-h6")]: { fontSize: "var(--ed-h6-size)" },

    ".cm-md-em": { fontStyle: "italic" },
    ".cm-md-strong": { fontWeight: "700" },
    ".cm-md-strike": { textDecoration: "line-through" },
    ".cm-md-code": {
      fontFamily: "var(--ed-font-mono)",
      backgroundColor: "var(--ed-color-code-bg)",
      borderRadius: "3px",
    },
    ".cm-md-link, .cm-md-image": { color: "var(--ed-color-link)" },
    ".cm-md-link": { textDecoration: "underline" },
    ".cm-md-html": { color: "var(--ed-color-markup)" },

    ".cm-md-quote": { color: "var(--ed-color-quote)" },
    [live(".cm-md-quote")]: {
      borderLeft: "3px solid var(--ed-color-rule)",
      paddingLeft: "0.9em",
    },
    ".cm-md-codeblock": {
      fontFamily: "var(--ed-font-mono)",
      backgroundColor: "var(--ed-color-code-bg)",
    },
    ".cm-md-fence": { color: "var(--ed-color-markup)" },
    ".cm-md-table": { fontFamily: "var(--ed-font-mono)" },
    ".cm-md-frontmatter": {
      fontFamily: "var(--ed-font-mono)",
      color: "var(--ed-color-markup)",
      backgroundColor: "var(--ed-color-code-bg)",
    },
    ".cm-md-frontmatter-first": { borderRadius: "6px 6px 0 0" },
    ".cm-md-frontmatter-last": { borderRadius: "0 0 6px 6px" },

    // a line whose whole text is hidden takes no room
    ".cm-md-collapsed": {
      height: "0",
      lineHeight: "0",
      fontSize: "0",
      padding: "0",
      overflow: "hidden",
    },
    ".cm-md-bullet": {
      display: "inline-block",
      width: "1em",
      color: "var(--ed-color-markup)",
    },
    ".cm-md-rule": {
      display: "inline-block",
      width: "100%",
      verticalAlign: "middle",
      borderTop: "1px solid var(--ed-color-rule)",
    },
    ".cm-md-checkbox": { margin: "0 0.4em 0 0", verticalAlign: "middle" },
  },
  { dark: true },
);
