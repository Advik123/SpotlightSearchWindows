import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";

function ghostFitsTop(query, ghost, top) {
  if (!top || !ghost || !query) return false;
  const full = `${query}${ghost}`.toLowerCase();
  const title = String(top.title || "").toLowerCase();
  if (title === full || title.startsWith(full)) return true;
  return title.split(/[^a-z0-9]+/).some((word) => word === full || word.startsWith(full));
}

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "apps", label: "Apps" },
  { id: "folders", label: "Folders" },
  { id: "actions", label: "Actions" },
  { id: "calc", label: "Calculator" },
];

function KindIcon({ item }) {
  if (item.icon) {
    return <img className="result-icon" src={item.icon} alt="" draggable={false} />;
  }
  const label =
    item.kind === "calc" ? "=" : item.kind === "conversion" ? "↔" : item.kind === "folder" ? "📁" : item.kind === "action" ? "✦" : item.kind === "ai" ? "✧" : "⌘";
  return <div className={`result-fallback kind-${item.kind}`}>{label}</div>;
}

export default function App() {
  const inputRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [ghost, setGhost] = useState("");
  const [results, setResults] = useState([]);
  const [aiSuggestions, setAiSuggestions] = useState([]);
  const [selected, setSelected] = useState(0);
  const [category, setCategory] = useState("all");
  const [mode, setMode] = useState("suggestions");
  const [shot, setShot] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [actionHost, setActionHost] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [status, setStatus] = useState("");
  const [aiPending, setAiPending] = useState(false);
  const queryRef = useRef("");
  const resultsRef = useRef([]);

  const expanded = visible && (query.length > 0 || Boolean(pendingAction) || Boolean(actionHost) || results.length > 0);
  const visibleResults = useMemo(() => {
    if (!aiSuggestions.length) return results;
    const seen = new Set(results.map((item) => item.title.toLowerCase()));
    const extra = aiSuggestions.filter((item) => !seen.has(item.title.toLowerCase()));
    return [...results, ...extra].slice(0, 12);
  }, [results, aiSuggestions]);
  const selectedItem = visibleResults[selected] || null;

  const glassStyle = useMemo(() => {
    if (!shot || !metrics?.display || !metrics?.window) return undefined;
    const { display, window: win } = metrics;
    return {
      backgroundImage: `url(${shot})`,
      backgroundSize: `${display.width}px ${display.height}px`,
      backgroundPosition: `${display.x - win.x}px ${display.y - win.y}px`,
    };
  }, [shot, metrics]);

  const runSearch = useCallback(async (nextQuery, nextCategory) => {
    if (!window.spotlight) return;
    const payload = await window.spotlight.search(nextQuery, nextCategory);
    if (queryRef.current !== nextQuery) return;
    setResults(payload.results || []);
    setGhost(payload.ghost || "");
    setMode(payload.mode || "results");
    setSelected(0);
  }, []);

  const runSuggest = useCallback(async (nextQuery, localResults) => {
    if (!window.spotlight?.suggest || !nextQuery || nextQuery.trim().length < 2) {
      setAiPending(false);
      return;
    }
    setAiPending(true);
    try {
      const payload = await window.spotlight.suggest(nextQuery, {
        results: (localResults || []).slice(0, 8).map((item) => ({
          kind: item.kind,
          title: item.title,
        })),
      });
      if (queryRef.current !== nextQuery || payload?.stale) return;
      if (!payload?.ok) return;
      const top = (localResults || [])[0];
      if (payload.ghost && ghostFitsTop(nextQuery, payload.ghost, top)) setGhost(payload.ghost);
      setAiSuggestions(payload.suggestions || []);
    } finally {
      if (queryRef.current === nextQuery) setAiPending(false);
    }
  }, []);

  useEffect(() => {
    if (!window.spotlight) {
      setVisible(true);
      runSearch("", "all");
      return undefined;
    }
    const offShow = window.spotlight.onShow((payload) => {
      setClosing(false);
      setVisible(true);
      setQuery("");
      setCategory("all");
      setActionHost(null);
      setPendingAction(null);
      setStatus("");
      setAiSuggestions([]);
      setShot(payload.screenshot);
      setMetrics({ display: payload.display, window: payload.window });
      runSearch("", "all");
      requestAnimationFrame(() => inputRef.current?.focus());
    });
    const offHide = window.spotlight.onHide(() => {
      setClosing(true);
      setTimeout(() => {
        setVisible(false);
        setClosing(false);
      }, 150);
    });
    return () => {
      offShow();
      offHide();
    };
  }, [runSearch]);

  useEffect(() => {
    queryRef.current = query;
    setAiSuggestions([]);
  }, [query]);

  useEffect(() => {
    resultsRef.current = results;
  }, [results]);

  useEffect(() => {
    if (!visible) return;
    const handle = setTimeout(() => runSearch(query, category), query ? 40 : 0);
    return () => clearTimeout(handle);
  }, [query, category, visible, runSearch]);

  useEffect(() => {
    if (!visible || pendingAction || actionHost) {
      setAiPending(false);
      return undefined;
    }
    const handle = setTimeout(() => runSuggest(query, resultsRef.current), 320);
    return () => clearTimeout(handle);
  }, [query, visible, pendingAction, actionHost, runSuggest]);

  useEffect(() => {
    if (!window.spotlight || !visible) return;
    window.spotlight.setExpanded(Boolean(expanded)).then((payload) => {
      if (payload?.window) {
        setMetrics((prev) => (prev ? { ...prev, window: payload.window } : prev));
      }
    });
  }, [expanded, visible]);

  const hide = () => window.spotlight?.hide();

  const activate = async (item) => {
    if (!item) return;
    if (item.needsInput && !pendingAction) {
      setPendingAction(item);
      setQuery("");
      setGhost("");
      setStatus("");
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    if (pendingAction) {
      const result = await window.spotlight.activate(pendingAction, { input: query });
      if (!result?.ok) setStatus(result?.error || "Could not complete that action");
      return;
    }
    await window.spotlight.activate(item);
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (pendingAction) {
        setPendingAction(null);
        setQuery("");
        return;
      }
      if (actionHost) {
        setActionHost(null);
        runSearch(query, category);
        return;
      }
      hide();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((i) => Math.min(visibleResults.length - 1, i + 1));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((i) => Math.max(0, i - 1));
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      if (ghost) {
        setQuery((q) => q + ghost);
        return;
      }
      if (selectedItem?.actions?.length) {
        setActionHost(selectedItem);
        setResults(selectedItem.actions);
        setAiSuggestions([]);
        setSelected(0);
        setGhost("");
      }
      return;
    }
    const caretAtEnd =
      event.currentTarget.selectionStart === query.length && event.currentTarget.selectionEnd === query.length;
    if (event.key === "ArrowRight" && caretAtEnd && selectedItem?.actions?.length && !actionHost) {
      event.preventDefault();
      setActionHost(selectedItem);
      setResults(selectedItem.actions);
      setAiSuggestions([]);
      setSelected(0);
      setGhost("");
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      activate(pendingAction ? pendingAction : selectedItem);
    }
  };

  if (!visible && window.spotlight) {
    return <div className="stage" />;
  }

  return (
    <div className="stage" onMouseDown={(event) => event.target === event.currentTarget && hide()}>
      <div className={`shell ${closing ? "is-closing" : "is-open"} ${expanded ? "is-expanded" : "is-collapsed"}`}>
        <div className="glass">
          <div className="glass-shot" style={glassStyle} />
          <div className="glass-tint" />
          <div className="glass-shine" />
          <div className="glass-content">
            <div className="search-row">
              <svg className="search-glyph" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
                <path d="M16.2 16.2 L20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              <div className="search-field">
                <input
                  ref={inputRef}
                  className={ghost && !pendingAction ? "has-ghost" : ""}
                  value={query}
                  spellCheck={false}
                  autoFocus
                  placeholder={
                    pendingAction
                      ? pendingAction.inputPlaceholder || "Folder name"
                      : actionHost
                        ? `${actionHost.title} actions`
                        : "Spotlight Search"
                  }
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={onKeyDown}
                />
                {!pendingAction && ghost ? (
                  <div className="ghost" aria-hidden="true">
                    <span className="ghost-typed">{query}</span>
                    <span className="ghost-rest">{ghost}</span>
                  </div>
                ) : null}
              </div>
            </div>

            {expanded ? (
              <div className="panel">
                {!pendingAction && !actionHost && query ? (
                  <div className="chips">
                    {CATEGORIES.map((chip) => (
                      <button
                        key={chip.id}
                        className={`chip ${category === chip.id ? "is-active" : ""}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setCategory(chip.id)}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="section-label">
                  {pendingAction
                    ? "Type a name, then press Enter"
                    : actionHost
                      ? `${actionHost.title} Actions`
                      : mode === "suggestions"
                        ? "Suggestions"
                        : aiPending
                          ? "Top Hits · thinking"
                          : "Top Hits"}
                </div>

                <div className="results">
                  {visibleResults.length === 0 ? (
                    <div className="empty">{query ? "No matches" : "Start typing to search"}</div>
                  ) : (
                    visibleResults.map((item, index) => (
                      <button
                        key={item.id}
                        className={`result ${index === selected ? "is-selected" : ""}`}
                        onMouseEnter={() => setSelected(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => activate(item)}
                      >
                        <KindIcon item={item} />
                        <div className="result-copy">
                          <div className="result-title">{item.title}</div>
                          <div className="result-sub">{item.subtitle}</div>
                        </div>
                        {item.actions?.length ? <div className="result-hint">Tab</div> : null}
                        {item.kind === "calc" || item.kind === "conversion" ? <div className="result-hint">Copy</div> : null}
                        {item.kind === "ai" ? <div className="result-hint">Suggest</div> : null}
                      </button>
                    ))
                  )}
                </div>
                {status ? <div className="status">{status}</div> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
