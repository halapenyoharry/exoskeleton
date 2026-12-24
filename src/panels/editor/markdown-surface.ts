// Markdown drawn over the raw text.
//
// Nothing here changes the document. Every effect is a decoration: a class on a
// line, a class on a range, or a range shown as something else (hidden marker,
// bullet, rule, checkbox). The text underneath stays exactly what was typed,
// so a file opened and saved without edits is byte-identical.
//
// Three views of one buffer, picked by `mode`:
//   source  every Markdown marker stays visible, quieter than the text;
//           wiki links and tags stay plain text.
//   live    markers hide, except on the line or selection where the cursor is;
//           wiki links and tags read as links and tags.
//   reading everything hides, wiki links and tags read as links and tags,
//           and the buffer is read-only (set in editor-state).

import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { frontmatterBlock } from "../../utils/text-exact.ts";
import { scanDocWikiLinksAndTags, type TagMatch, type WikiLinkMatch } from "./wiki-and-tags.ts";

export type ViewMode = "source" | "live" | "reading";

export interface BuiltDecorations {
  decorations: DecorationSet;
  /** The ranges drawn as something else; the cursor steps over them whole. */
  atomic: DecorationSet;
}

interface Span {
  from: number;
  to: number;
}

class BulletWidget extends WidgetType {
  eq(other: WidgetType): boolean {
    return other instanceof BulletWidget;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-md-bullet";
    el.textContent = "•";
    return el;
  }
}

class RuleWidget extends WidgetType {
  eq(other: WidgetType): boolean {
    return other instanceof RuleWidget;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-md-rule";
    return el;
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;
  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }
  eq(other: WidgetType): boolean {
    return other instanceof CheckboxWidget && other.checked === this.checked;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-md-checkbox";
    box.checked = this.checked;
    // Ticking a box is an edit like any other: it flips one character, and
    // only where the buffer allows editing (not in the reading view).
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      const at = view.posAtDOM(box);
      const marker = view.state.sliceDoc(at, at + 3);
      if (marker.length !== 3 || marker[0] !== "[" || marker[2] !== "]") return;
      view.dispatch({
        changes: { from: at + 1, to: at + 2, insert: marker[1] === " " ? "x" : " " },
      });
    });
    return box;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const rule = Decoration.replace({ widget: new RuleWidget() });
const hidden = Decoration.replace({});
const markupMark = Decoration.mark({ class: "cm-md-markup" });
const collapsedLine = Decoration.line({ class: "cm-md-collapsed" });

function lineClass(name: string): Decoration {
  return Decoration.line({ class: name });
}

/** Line numbers (inclusive) each selection range touches. */
function selectedLineSpans(state: EditorState): Span[] {
  return state.selection.ranges.map((r) => ({
    from: state.doc.lineAt(r.from).number,
    to: state.doc.lineAt(r.to).number,
  }));
}

/**
 * Work out every decoration for the given document ranges. Pure: it reads the
 * state and returns decorations, so it can be checked without a screen.
 */
export function buildMarkdownDecorations(
  state: EditorState,
  mode: ViewMode,
  ranges: readonly Span[],
): BuiltDecorations {
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const replacedSpans: Span[] = [];
  const frontmatter = frontmatterBlock(doc);
  const selected = mode === "live" ? selectedLineSpans(state) : [];
  const seen = new Set<string>();

  const lineIsActive = (lineNo: number) => selected.some((s) => lineNo >= s.from && lineNo <= s.to);
  /** Whether a marker at `pos` stays visible. */
  const staysVisible = (pos: number) =>
    mode === "source" || (mode === "live" && lineIsActive(doc.lineAt(pos).number));
  /** Whether anything in from..to is on a selected line (for whole blocks). */
  const blockIsActive = (from: number, to: number) =>
    mode === "source" ||
    (mode === "live" &&
      selected.some((s) => s.to >= doc.lineAt(from).number && s.from <= doc.lineAt(to).number));

  function replace(from: number, to: number, deco: Decoration) {
    if (from >= to) return;
    if (replacedSpans.some((r) => from < r.to && to > r.from)) return;
    replacedSpans.push({ from, to });
    out.push(deco.range(from, to));
    atomic.push(deco.range(from, to));
  }

  /** A marker: quiet when visible, gone when hidden. */
  function marker(from: number, to: number) {
    if (from >= to) return;
    if (staysVisible(from)) out.push(markupMark.range(from, to));
    else replace(from, to, hidden);
  }

  function styled(from: number, to: number, className: string) {
    if (from < to) out.push(Decoration.mark({ class: className }).range(from, to));
  }

  function linesOf(from: number, to: number, className: string) {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    const deco = lineClass(className);
    for (let n = first; n <= last; n++) out.push(deco.range(doc.line(n).from));
  }

  if (frontmatter) {
    for (let n = frontmatter.firstLine; n <= frontmatter.lastLine; n++) {
      const edge =
        n === frontmatter.firstLine
          ? " cm-md-frontmatter-first"
          : n === frontmatter.lastLine
            ? " cm-md-frontmatter-last"
            : "";
      out.push(lineClass(`cm-md-frontmatter${edge}`).range(doc.line(n).from));
    }
  }

  const maxTo = ranges.reduce((m, r) => Math.max(m, Math.min(r.to, doc.length)), 0);
  const tree = ensureSyntaxTree(state, maxTo, 500) ?? syntaxTree(state);

  // Wiki links (`[[other note]]`) and tags (`#idea`) are styled in Live and
  // Reading views, and deliberately stay plain text in Source view.
  let wikiLinks: WikiLinkMatch[] = [];
  let tags: TagMatch[] = [];
  if (mode !== "source") {
    const excluded: Span[] = [];
    if (frontmatter) excluded.push({ from: 0, to: frontmatter.to });
    for (const range of ranges) {
      const firstLine = doc.lineAt(Math.max(0, Math.min(range.from, doc.length)));
      const lastLine = doc.lineAt(Math.max(firstLine.from, Math.min(range.to, doc.length)));
      tree.iterate({
        from: firstLine.from,
        to: lastLine.to,
        enter: (node) => {
          const { name, from, to } = node;
          if (name === "Document") return;
          if (frontmatter && from <= frontmatter.to) return false;
          if (
            name === "FencedCode" ||
            name === "CodeBlock" ||
            name === "InlineCode" ||
            name === "HTMLBlock" ||
            name === "HTMLTag" ||
            name === "Comment" ||
            name === "Autolink" ||
            name === "URL"
          ) {
            excluded.push({ from, to });
            return false;
          }
          if (name === "Link" || name === "Image") {
            const insideDoubleBrackets =
              doc.sliceString(from, from + 2) === "[[" ||
              (from > 0 &&
                doc.sliceString(from - 1, from + 1) === "[[" &&
                doc.sliceString(to - 1, to + 1) === "]]");
            if (!insideDoubleBrackets) {
              excluded.push({ from, to });
            }
          }
        },
      });
    }
    const scanned = scanDocWikiLinksAndTags(doc, ranges, excluded);
    wikiLinks = scanned.wikiLinks;
    tags = scanned.tags;

    for (const link of wikiLinks) {
      const visible = staysVisible(link.from);
      const attributes: Record<string, string> = {
        "data-wiki-target": link.target,
      };
      if (link.heading !== undefined) attributes["data-wiki-heading"] = link.heading;
      if (!visible) attributes["data-wiki-rendered"] = "true";

      if (visible) out.push(markupMark.range(link.from, link.displayFrom));
      else replace(link.from, link.displayFrom, hidden);

      out.push(
        Decoration.mark({ class: "cm-md-wikilink", attributes }).range(
          link.displayFrom,
          link.displayTo,
        ),
      );

      if (visible) out.push(markupMark.range(link.displayTo, link.to));
      else replace(link.displayTo, link.to, hidden);
    }

    for (const tag of tags) {
      out.push(
        Decoration.mark({
          class: "cm-md-tag",
          attributes: { "data-tag": tag.name },
        }).range(tag.from, tag.to),
      );
    }
  }

  const overlapsWikiLink = (from: number, to: number) =>
    wikiLinks.length > 0 && wikiLinks.some((w) => from < w.to && to > w.from);

  for (const range of ranges) {
    tree.iterate({
      from: range.from,
      to: range.to,
      enter: (node) => {
        const { name, from, to } = node;
        if (name === "Document") return;
        // The frontmatter block is its own thing; the parser's reading of its
        // dashes and colons is ignored.
        if (frontmatter && from <= frontmatter.to) return false;
        const key = `${name}:${from}-${to}`;
        if (seen.has(key)) return;
        seen.add(key);
        const parentName = node.node.parent?.name ?? "";

        const heading = /^ATXHeading([1-6])$/.exec(name);
        if (heading) {
          linesOf(from, to, `cm-md-h cm-md-h${heading[1]}`);
          return;
        }
        const setext = /^SetextHeading([12])$/.exec(name);
        if (setext) {
          const last = doc.lineAt(to).number;
          const first = doc.lineAt(from).number;
          const deco = lineClass(`cm-md-h cm-md-h${setext[1]}`);
          for (let n = first; n < last; n++) out.push(deco.range(doc.line(n).from));
          return;
        }

        switch (name) {
          case "HeaderMark": {
            if (parentName.startsWith("ATX")) {
              const after = doc.sliceString(to, to + 1) === " " ? 1 : 0;
              marker(from, to + after);
            } else {
              // The ===== or ----- underline of a setext heading takes a whole line.
              const line = doc.lineAt(from);
              if (staysVisible(from)) out.push(markupMark.range(from, to));
              else {
                replace(line.from, line.to, hidden);
                out.push(collapsedLine.range(line.from));
              }
            }
            return;
          }
          case "Emphasis":
            if (!overlapsWikiLink(from, to)) styled(from, to, "cm-md-em");
            return;
          case "StrongEmphasis":
            if (!overlapsWikiLink(from, to)) styled(from, to, "cm-md-strong");
            return;
          case "Strikethrough":
            if (!overlapsWikiLink(from, to)) styled(from, to, "cm-md-strike");
            return;
          case "EmphasisMark":
          case "StrikethroughMark":
            if (!overlapsWikiLink(from, to)) marker(from, to);
            return;
          case "InlineCode":
            styled(from, to, "cm-md-code");
            return;
          case "CodeMark":
            if (parentName === "InlineCode") marker(from, to);
            return;
          case "Link":
          case "Image": {
            if (overlapsWikiLink(from, to)) return false;
            const marks: Span[] = [];
            for (let c = node.node.firstChild; c; c = c.nextSibling) {
              if (c.name === "LinkMark") marks.push({ from: c.from, to: c.to });
            }
            const open = marks[0];
            const close = marks[1];
            if (!open || !close) {
              styled(from, to, name === "Link" ? "cm-md-link" : "cm-md-image");
              return;
            }
            marker(open.from, open.to);
            styled(open.to, close.from, name === "Link" ? "cm-md-link" : "cm-md-image");
            marker(close.from, to);
            return;
          }
          case "Autolink": {
            for (let c = node.node.firstChild; c; c = c.nextSibling) {
              if (c.name === "LinkMark") marker(c.from, c.to);
              else if (c.name === "URL") styled(c.from, c.to, "cm-md-link");
            }
            return;
          }
          case "URL":
            if (parentName !== "Link" && parentName !== "Image" && parentName !== "Autolink") {
              styled(from, to, "cm-md-link");
            }
            return;
          case "Blockquote":
            linesOf(from, to, "cm-md-quote");
            return;
          case "QuoteMark": {
            const after = doc.sliceString(to, to + 1) === " " ? 1 : 0;
            marker(from, to + after);
            return;
          }
          case "ListMark": {
            const bulleted = node.node.parent?.parent?.name === "BulletList";
            if (!bulleted) {
              out.push(markupMark.range(from, to));
            } else if (staysVisible(from)) {
              out.push(markupMark.range(from, to));
            } else {
              replace(from, to, bullet);
            }
            return;
          }
          case "TaskMarker": {
            if (staysVisible(from)) out.push(markupMark.range(from, to));
            else {
              const checked = /\[[xX]\]/.test(doc.sliceString(from, to));
              replace(from, to, Decoration.replace({ widget: new CheckboxWidget(checked) }));
            }
            return;
          }
          case "HorizontalRule": {
            if (staysVisible(from)) out.push(markupMark.range(from, to));
            else replace(from, to, rule);
            return;
          }
          case "Escape":
            if (!overlapsWikiLink(from, to)) marker(from, from + 1);
            return;
          case "FencedCode": {
            linesOf(from, to, "cm-md-codeblock");
            const marks: Span[] = [];
            for (let c = node.node.firstChild; c; c = c.nextSibling) {
              if (c.name === "CodeMark") marks.push({ from: c.from, to: c.to });
            }
            const fenceLines = [doc.lineAt(from)];
            if (marks.length >= 2) fenceLines.push(doc.lineAt(to));
            const active = blockIsActive(from, to);
            for (const line of fenceLines) {
              if (active) out.push(lineClass("cm-md-fence").range(line.from));
              else {
                replace(line.from, line.to, hidden);
                out.push(collapsedLine.range(line.from));
              }
            }
            return false;
          }
          case "CodeBlock":
            linesOf(from, to, "cm-md-codeblock");
            return false;
          case "Table":
            linesOf(from, to, "cm-md-table");
            return;
          case "TableDelimiter":
            if (!overlapsWikiLink(from, to)) styled(from, to, "cm-md-markup");
            return;
          case "HTMLBlock":
          case "HTMLTag":
          case "Comment":
            styled(from, to, "cm-md-html");
            return;
        }
      },
    });
  }

  return {
    decorations: Decoration.set(out, true),
    atomic: Decoration.set(atomic, true),
  };
}

function surfacePlugin(mode: ViewMode) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      atomic: DecorationSet;
      constructor(view: EditorView) {
        const built = buildMarkdownDecorations(view.state, mode, view.visibleRanges);
        this.decorations = built.decorations;
        this.atomic = built.atomic;
      }
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.selectionSet ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          const built = buildMarkdownDecorations(update.state, mode, update.view.visibleRanges);
          this.decorations = built.decorations;
          this.atomic = built.atomic;
        }
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (plugin) =>
        EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
    },
  );
}

/** The markdown language: always on, so switching view never re-parses. */
export const markdownLanguageSupport: Extension = markdown({
  base: markdownLanguage,
  addKeymap: false,
});

/** The drawing for one view. Swapped as a whole when the view changes. */
export function markdownSurface(mode: ViewMode): Extension {
  return [
    EditorView.editorAttributes.of({ class: `exo-mode-${mode}` }),
    EditorView.contentAttributes.of(mode === "reading" ? { "aria-readonly": "true" } : {}),
    surfacePlugin(mode),
  ];
}
