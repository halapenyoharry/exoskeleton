// One thing, looked at by itself: the picture, the opening of the text, or
// what the graph says of it. A click anywhere or Escape goes back.
import { useEffect, useState } from "react";
import type { ContentResolver } from "../../bundle/types.ts";
import type { Thing } from "./model.ts";
import { isPicture } from "./thumbs.ts";

const OPENING = 20000;

export function OneThing({
  thing,
  resolver,
  onClose,
}: {
  thing: Thing;
  resolver?: ContentResolver;
  onClose: () => void;
}) {
  const { path, format } = thing;
  const [url, setUrl] = useState<string | null>(null);
  const [words, setWords] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    if (path && resolver && isPicture(format)) {
      void resolver.readBytes?.(path).then((bytes) => {
        if (!bytes || gone) return;
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: format }));
        setUrl(made);
      });
    } else if (path && resolver && /^text\/|json/.test(format ?? "")) {
      void resolver.readText(path).then((t) => {
        if (t && !gone) setWords(t.length > OPENING ? `${t.slice(0, OPENING)}…` : t);
      });
    }
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path, format, resolver]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="json-containment-one">
      <button
        type="button"
        className="json-containment-one-back"
        onClick={onClose}
        aria-label="Close"
      />
      <figure>
        {url && <img src={url} alt={thing.label} />}
        {words !== null && <pre>{words}</pre>}
        <figcaption>
          <strong>{thing.label}</strong>
          {thing.about && <span>{thing.about}</span>}
          {path && <span>{path}</span>}
        </figcaption>
      </figure>
    </div>
  );
}
