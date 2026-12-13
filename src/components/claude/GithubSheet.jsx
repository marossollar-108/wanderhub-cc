import { useEffect, useMemo, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { githubOverview, githubRepo, githubSearch } from '../../api.js';
import { useAppState } from '../../store.js';
import { commitType, groupByDay, highlightParts, relativeTime, repoColor, shortRepo } from './githubNews.js';

const PAGE = 100;

function Marked({ text, query }) {
  return highlightParts(text, query).map((p, i) =>
    p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>,
  );
}

/** Ľavý dokovaný sheet „Vývoj“: repozitáre, ich commity a hľadanie naprieč účtom. */
export default function GithubSheet() {
  const github = useAppState((s) => s.settings.github) || {};
  const login = (github.login || '').trim();
  const colors = github.repoColors || {};
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(Boolean((github.login || '').trim()));
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [repo, setRepo] = useState(null);
  const [repoData, setRepoData] = useState(null);
  const [repoLoading, setRepoLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!login) {
      setLoading(false);
      setOverview(null);
      setError(null);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    githubOverview(login)
      .then((d) => alive && setOverview(d))
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [login, tick]);

  useEffect(() => {
    const q = query.trim();
    if (!login || q.length < 2) {
      setResults(null);
      setSearching(false);
      return undefined;
    }
    let alive = true;
    setSearching(true);
    setResults(null);
    const t = setTimeout(() => {
      githubSearch(login, q)
        .then((d) => alive && setResults(d))
        .catch((e) => alive && setError(String(e)))
        .finally(() => alive && setSearching(false));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, login]);

  const openRepo = async (r) => {
    setRepo(r);
    setRepoData(null);
    setError(null);
    setRepoLoading(true);
    try {
      setRepoData(await githubRepo(login, r.fullName, 1));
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
      const next = await githubRepo(login, repo.fullName, (repoData.page || 1) + 1);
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
  const searchingNow = Boolean(login) && q.length >= 2;
  const commits = searchingNow ? results?.commits || [] : repoData?.commits || [];
  const groups = useMemo(() => groupByDay(commits), [commits]);
  const hasMore = !searchingNow && repoData && repoData.commits.length >= PAGE && repoData.commits.length % PAGE === 0;

  return (
    <aside className="gh-sheet">
      <header className="gh-head">
        <div className="gh-head-row">
          <span className="gh-title">Vývoj</span>
          <button type="button" className="gh-icon" title="Obnoviť" aria-label="Obnoviť" onClick={refresh}>
            ↻
          </button>
        </div>
        <div className="gh-sub">
          {login ? `GitHub · ${login}` : 'GitHub login nie je nastavený'}
          {overview?.totalCommits != null ? ` · ${overview.totalCommits} commitov` : ''}
        </div>
        <input
          className="gh-search"
          value={query}
          spellCheck={false}
          placeholder="Hľadať v commitoch…"
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>

      <div className="gh-scroll">
        {!login && <div className="gh-note">Login nastav v Nastaveniach → GitHub / Vývoj.</div>}
        {error && <div className="gh-error">{error}</div>}

        {searchingNow ? (
          <>
            {searching && <div className="gh-note">Hľadám…</div>}
            {!searching && results && (
              <div className="gh-results-meta">
                {results.totalCount != null ? `${results.totalCount} výsledkov` : ''}
              </div>
            )}
            {!searching && results && groups.length === 0 && <div className="gh-note">Nič sa nenašlo.</div>}
            {groups.map((g) => (
              <section key={g.key} className="gh-day">
                <div className="gh-day-label">{g.label}</div>
                {g.items.map((c) => (
                  <CommitRow key={c.sha} c={c} colors={colors} query={q} showRepo />
                ))}
              </section>
            ))}
          </>
        ) : repo ? (
          <>
            <button type="button" className="gh-back" onClick={back}>
              ‹ Repozitáre
            </button>
            <div className="gh-repo-head" style={{ '--repo': repoColor(repo.fullName, colors) }}>
              <span className="gh-dot" />
              <div className="gh-repo-head-text">
                <div className="gh-repo-name">{shortRepo(repo.fullName)}</div>
                <div className="gh-repo-owner">{repo.owner}</div>
              </div>
              {repo.private && <span className="gh-private">private</span>}
            </div>
            {repoLoading && <div className="gh-note">Načítavam commity…</div>}
            {!repoLoading && repoData && groups.length === 0 && <div className="gh-note">Žiadne commity.</div>}
            {groups.map((g) => (
              <section key={g.key} className="gh-day">
                <div className="gh-day-label">{g.label}</div>
                {g.items.map((c) => (
                  <CommitRow key={c.sha} c={c} colors={colors} query="" showRepo={false} />
                ))}
              </section>
            ))}
            {!repoLoading && hasMore && (
              <button type="button" className="gh-more-btn" onClick={loadMore} disabled={more}>
                {more ? 'Načítavam…' : 'Načítať ďalšie'}
              </button>
            )}
          </>
        ) : (
          <>
            {loading && !overview && <div className="gh-note">Načítavam…</div>}
            {overview?.repos?.length === 0 && <div className="gh-note">Žiadne repozitáre.</div>}
            {overview?.repos?.map((r) => (
              <button
                type="button"
                key={r.fullName}
                className="gh-repo"
                style={{ '--repo': repoColor(r.fullName, colors) }}
                onClick={() => openRepo(r)}
              >
                <span className="gh-bar" />
                <span className="gh-repo-main">
                  <span className="gh-repo-name">
                    {r.name}
                    {r.private && <span className="gh-private">private</span>}
                  </span>
                  <span className="gh-repo-latest">{r.latest?.title || r.description || 'bez commitov'}</span>
                </span>
                <span className="gh-repo-time">{relativeTime(r.latest?.date || r.pushedAt)}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

function CommitRow({ c, colors, query, showRepo }) {
  const type = commitType(c.title);
  const body = String(c.body || '').trim();
  return (
    <div className="gh-commit">
      <div className="gh-commit-top">
        <span className={`gh-type gh-${type.kind}`}>{type.label}</span>
        {showRepo && (
          <span className="gh-repo-badge" style={{ '--repo': repoColor(c.repo, colors) }} title={c.repo}>
            {shortRepo(c.repo)}
          </span>
        )}
        <span className="gh-commit-when">{relativeTime(c.date)}</span>
      </div>
      <div className="gh-commit-title">
        <Marked text={c.title} query={query} />
      </div>
      {(body || c.url) && (
        <details className="gh-details">
          <summary>Viac</summary>
          {body && (
            <div className="gh-commit-body">
              <Marked text={body} query={query} />
            </div>
          )}
          <div className="gh-commit-meta">
            {c.shortSha}
            {c.author ? ` · ${c.author}` : ''}
          </div>
          {c.url && (
            <button type="button" className="gh-link" onClick={() => openUrl(c.url).catch(() => {})}>
              Otvoriť na GitHube
            </button>
          )}
        </details>
      )}
    </div>
  );
}
