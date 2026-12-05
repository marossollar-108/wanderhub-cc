import { useEffect, useMemo, useState } from 'react';
import * as api from './api.js';
import { commitType, groupByDay, highlightParts, relativeTime, repoColor, shortRepo } from '../components/claude/githubNews.js';

function Marked({ text, query }) {
  return highlightParts(text, query).map((p, i) =>
    p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>,
  );
}

/** Mobilná obrazovka „Vývoj“: repozitáre, commity a hľadanie naprieč účtom. */
export default function NewsScreen({ onBack }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [repo, setRepo] = useState(null);
  const [repoData, setRepoData] = useState(null);
  const [repoLoading, setRepoLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .getGithubOverview()
      .then((d) => alive && setOverview(d))
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tick]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setSearching(false);
      return undefined;
    }
    let alive = true;
    setSearching(true);
    setResults(null);
    const t = setTimeout(() => {
      api
        .getGithubSearch(q)
        .then((d) => alive && setResults(d))
        .catch((e) => alive && setError(String(e)))
        .finally(() => alive && setSearching(false));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  const openRepo = async (r) => {
    setRepo(r);
    setRepoData(null);
    setError(null);
    setRepoLoading(true);
    try {
      setRepoData(await api.getGithubRepo(r.fullName, 1));
    } catch (e) {
      setError(String(e));
    } finally {
      setRepoLoading(false);
    }
  };

  const loadMore = async () => {
    if (!repo || !repoData) return;
    setMore(true);
    try {
      const next = await api.getGithubRepo(repo.fullName, (repoData.page || 1) + 1);
      setRepoData((d) => ({ ...d, page: next.page, commits: [...d.commits, ...next.commits] }));
    } catch (e) {
      setError(String(e));
    } finally {
      setMore(false);
    }
  };

  const back = () => {
    setRepo(null);
    setRepoData(null);
  };
  const refresh = () => {
    back();
    setTick((n) => n + 1);
  };

  const q = query.trim();
  const searchingNow = q.length >= 2;
  const colors = overview?.repoColors || {};
  const commits = searchingNow ? results?.commits || [] : repoData?.commits || [];
  const groups = useMemo(() => groupByDay(commits), [commits]);
  const hasMore = !searchingNow && repoData && repoData.commits.length >= 100 && repoData.commits.length % 100 === 0;

  return (
    <div className="rm-news">
      <header className="rm-term-head">
        <button type="button" className="rm-icon-btn" onClick={onBack} aria-label="Späť">
          ‹
        </button>
        <span className="rm-term-title">Vývoj</span>
        <button type="button" className="rm-icon-btn" onClick={refresh} aria-label="Obnoviť">
          ↻
        </button>
      </header>

      <div className="rm-news-search-wrap">
        <input
          className="rm-news-search"
          value={query}
          spellCheck={false}
          placeholder="Hľadať v commitoch…"
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="rm-news-meta">GitHub · {overview?.login || '…'}</span>
      </div>

      <div className="rm-news-list">
        {error && <div className="rm-news-error">{error}</div>}

        {searchingNow ? (
          <>
            {searching && <div className="rm-news-note">Hľadám…</div>}
            {!searching && results && (
              <div className="rm-news-meta">
                {results.totalCount != null ? `${results.totalCount} výsledkov` : ''}
              </div>
            )}
            {!searching && results && groups.length === 0 && <div className="rm-news-note">Nič sa nenašlo.</div>}
            {groups.map((g) => (
              <section key={g.key}>
                <div className="rm-news-day">{g.label}</div>
                {g.items.map((c) => (
                  <CommitCard key={c.sha} c={c} colors={colors} query={q} showRepo />
                ))}
              </section>
            ))}
          </>
        ) : repo ? (
          <>
            <button type="button" className="rm-news-back" onClick={back}>
              ‹ Repozitáre
            </button>
            <div className="rm-news-repo-head">
              <span className="rm-news-dot" style={{ background: repoColor(repo.fullName, colors) }} />
              <span className="rm-news-repo-name">{shortRepo(repo.fullName)}</span>
              <span className="rm-news-meta">{repo.owner}</span>
            </div>
            {repoLoading && <div className="rm-news-note">Načítavam commity…</div>}
            {!repoLoading && repoData && groups.length === 0 && <div className="rm-news-note">Žiadne commity.</div>}
            {groups.map((g) => (
              <section key={g.key}>
                <div className="rm-news-day">{g.label}</div>
                {g.items.map((c) => (
                  <CommitCard key={c.sha} c={c} colors={colors} query="" showRepo={false} />
                ))}
              </section>
            ))}
            {!repoLoading && hasMore && (
              <button type="button" className="rm-btn small" onClick={loadMore} disabled={more}>
                {more ? 'Načítavam…' : 'Načítať ďalšie'}
              </button>
            )}
          </>
        ) : (
          <>
            {loading && !overview && <div className="rm-news-note">Načítavam…</div>}
            {overview?.repos?.length === 0 && <div className="rm-news-note">Žiadne repozitáre.</div>}
            {overview?.repos?.map((r) => (
              <button type="button" key={r.fullName} className="rm-news-repo" onClick={() => openRepo(r)}>
                <span className="rm-news-bar" style={{ background: repoColor(r.fullName, colors) }} />
                <span className="rm-news-repo-main">
                  <span className="rm-news-repo-name">{r.name}</span>
                  <span className="rm-news-repo-latest">{r.latest?.title || r.description || 'bez commitov'}</span>
                </span>
                <span className="rm-news-when">{relativeTime(r.latest?.date || r.pushedAt)}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function CommitCard({ c, colors, query, showRepo }) {
  const type = commitType(c.title);
  const body = String(c.body || '').trim();
  const open = () => {
    if (!c.url) return;
    try {
      window.open(c.url, '_blank', 'noopener');
    } catch {
      // prehliadač zablokoval
    }
  };
  return (
    <div className="rm-news-commit">
      <div className="rm-news-commit-top">
        <span className={`rm-news-type ${type.kind}`}>{type.label}</span>
        {showRepo && (
          <span className="rm-news-repo-badge" style={{ background: repoColor(c.repo, colors) }}>
            {shortRepo(c.repo)}
          </span>
        )}
        <span className="rm-news-when">{relativeTime(c.date)}</span>
      </div>
      <div className="rm-news-title">
        <Marked text={c.title} query={query} />
      </div>
      {(body || c.url) && (
        <details className="rm-news-details">
          <summary>Viac</summary>
          {body && (
            <div className="rm-news-body">
              <Marked text={body} query={query} />
            </div>
          )}
          <div className="rm-news-sha">
            {c.shortSha}
            {c.author ? ` · ${c.author}` : ''}
          </div>
          {c.url && (
            <button type="button" className="rm-news-link" onClick={open}>
              Otvoriť na GitHube
            </button>
          )}
        </details>
      )}
    </div>
  );
}
