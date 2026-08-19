import { useEffect, useMemo, useState } from "react";
import Database from "@tauri-apps/plugin-sql";
import { fetch } from "@tauri-apps/plugin-http";
import "./App.css";

type Page =
  | "dashboard"
  | "mywork"
  | "team"
  | "table"
  | "settings";

type Worker = {
  id: number;
  name: string;
  created_at: string;
};

type Account = {
  id: number;
  worker_id: number | null;
  label: string;
  reddit_username: string;
  multilogin_profile_id: string | null;
  status: string;
  last_checked_at: string | null;
  created_at: string;
};

type CountRow = {
  count: number;
};

type SettingRow = {
  value: string;
};

type PostEvent = {
  account_id: number;
  reddit_post_id: string;
  subreddit: string;
  title: string;
  created_utc: number;
  permalink: string;
};

type ActivitySession = {
  id: number;
  account_id: number;
  started_at: string;
  ended_at: string;
  posts_count: number;
};

type ActivitySummary = {
  posts48h: number;
  posts7d: number;
  lastPostUtc: number | null;
  sessions: ActivitySession[];
};

function App() {
  const [page, setPage] =
    useState<Page>("dashboard");

  const [db, setDb] =
    useState<Database | null>(null);

  const [dbStatus, setDbStatus] =
    useState("NOT CONNECTED");

  const [dbConnected, setDbConnected] =
    useState(false);

  const [dbError, setDbError] =
    useState("");

  const [workers, setWorkers] =
    useState<Worker[]>([]);

  const [accounts, setAccounts] =
    useState<Account[]>([]);

  const [newWorkerName, setNewWorkerName] =
    useState("");

  const [teamLoading, setTeamLoading] =
    useState(false);

  const [checkingAccountIds, setCheckingAccountIds] =
    useState<number[]>([]);

  const [runCheckLoading, setRunCheckLoading] =
    useState(false);

  const [sessionGapHours, setSessionGapHours] =
    useState(4);

  const [activityByAccount, setActivityByAccount] =
    useState<Record<number, ActivitySummary>>({});

  const [accountsCount, setAccountsCount] =
    useState(0);

  const [subredditsCount, setSubredditsCount] =
    useState(0);

  const [queueCount, setQueueCount] =
    useState(0);

  const menu = [
    {
      id: "dashboard" as Page,
      label: "Dashboard",
    },
    {
      id: "mywork" as Page,
      label: "My Work",
    },
    {
      id: "team" as Page,
      label: "Team",
    },
    {
      id: "table" as Page,
      label: "Table",
    },
    {
      id: "settings" as Page,
      label: "Settings",
    },
  ];

  useEffect(() => {
    void initDatabase();
  }, []);

  async function initDatabase() {
    try {
      setDbStatus("CONNECTING...");
      setDbError("");

      const database =
        await Database.load(
          "sqlite:reddit-ops.db"
        );

      await database.execute(`
        CREATE TABLE IF NOT EXISTS workers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `);

      await database.execute(`
        CREATE TABLE IF NOT EXISTS accounts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          worker_id INTEGER,
          label TEXT NOT NULL,
          reddit_username TEXT NOT NULL,
          multilogin_profile_id TEXT,
          status TEXT DEFAULT 'active',
          last_checked_at TEXT,
          created_at TEXT NOT NULL
        )
      `);

      await database.execute(`
        CREATE TABLE IF NOT EXISTS subreddits (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          category TEXT,
          bot_bouncer TEXT,
          verification TEXT,
          performance REAL DEFAULT 0,
          last_used_at TEXT,
          notes TEXT,
          created_at TEXT NOT NULL
        )
      `);

      await database.execute(`
        CREATE TABLE IF NOT EXISTS sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id INTEGER NOT NULL,
          started_at TEXT,
          ended_at TEXT,
          posts_count INTEGER DEFAULT 0,
          filtered_count INTEGER DEFAULT 0,
          status TEXT,
          created_at TEXT NOT NULL
        )
      `);

      await database.execute(`
        CREATE TABLE IF NOT EXISTS post_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id INTEGER NOT NULL,
          reddit_post_id TEXT NOT NULL,
          subreddit TEXT,
          title TEXT,
          created_utc INTEGER NOT NULL,
          permalink TEXT,
          fetched_at TEXT NOT NULL,
          UNIQUE(account_id, reddit_post_id)
        )
      `);

      await database.execute(`
        CREATE INDEX IF NOT EXISTS idx_post_events_account_created
        ON post_events(account_id, created_utc)
      `);

      await database.execute(`
        CREATE TABLE IF NOT EXISTS posting_queue (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id INTEGER,
          subreddit_id INTEGER,
          content_path TEXT,
          title TEXT,
          position INTEGER,
          status TEXT DEFAULT 'planned',
          created_at TEXT NOT NULL
        )
      `);

      await database.execute(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT
        )
      `);

      await database.execute(`
        UPDATE accounts
        SET status = 'unchecked'
        WHERE last_checked_at IS NULL
      `);

      const savedGap =
        await loadSessionGap(database);

      setSessionGapHours(savedGap);
      setDb(database);
      setDbConnected(true);
      setDbStatus("SQLITE CONNECTED");

      await refreshAll(database);
    } catch (error) {
      console.error(error);

      setDb(null);
      setDbConnected(false);
      setDbStatus("DATABASE ERROR");

      if (error instanceof Error) {
        setDbError(error.message);
      } else {
        setDbError(String(error));
      }
    }
  }

  async function refreshAll(
    database: Database
  ) {
    await Promise.all([
      loadWorkers(database),
      loadAccounts(database),
      loadDashboardCounts(database),
      loadActivityData(database),
    ]);
  }

  async function loadWorkers(
    database = db
  ) {
    if (!database) return;

    try {
      const rows =
        await database.select<Worker[]>(
          `
          SELECT
            id,
            name,
            created_at
          FROM workers
          ORDER BY id DESC
          `
        );

      setWorkers(rows);
    } catch (error) {
      console.error(
        "Could not load workers:",
        error
      );
    }
  }

  async function loadAccounts(
    database = db
  ) {
    if (!database) return;

    try {
      const rows =
        await database.select<Account[]>(
          `
          SELECT
            id,
            worker_id,
            label,
            reddit_username,
            multilogin_profile_id,
            status,
            last_checked_at,
            created_at
          FROM accounts
          ORDER BY id DESC
          `
        );

      setAccounts(rows);
    } catch (error) {
      console.error(
        "Could not load accounts:",
        error
      );
    }
  }

  async function loadDashboardCounts(
    database = db
  ) {
    if (!database) return;

    try {
      const accounts =
        await database.select<CountRow[]>(
          `
          SELECT COUNT(*) AS count
          FROM accounts
          `
        );

      const subreddits =
        await database.select<CountRow[]>(
          `
          SELECT COUNT(*) AS count
          FROM subreddits
          `
        );

      const queue =
        await database.select<CountRow[]>(
          `
          SELECT COUNT(*) AS count
          FROM posting_queue
          WHERE status != 'posted'
          `
        );

      setAccountsCount(
        Number(accounts[0]?.count || 0)
      );

      setSubredditsCount(
        Number(subreddits[0]?.count || 0)
      );

      setQueueCount(
        Number(queue[0]?.count || 0)
      );
    } catch (error) {
      console.error(
        "Could not load dashboard counts:",
        error
      );
    }
  }

  async function loadSessionGap(
    database = db
  ) {
    if (!database) return 4;

    try {
      const rows =
        await database.select<SettingRow[]>(
          `
          SELECT value
          FROM settings
          WHERE key = 'session_gap_hours'
          LIMIT 1
          `
        );

      const value =
        Number(rows[0]?.value || 4);

      return [2, 3, 4, 6, 8].includes(value)
        ? value
        : 4;
    } catch (error) {
      console.error(
        "Could not load Session Gap:",
        error
      );
      return 4;
    }
  }

  async function loadActivityData(
    database = db
  ) {
    if (!database) return;

    try {
      const cutoff7d =
        Math.floor(Date.now() / 1000) -
        7 * 24 * 60 * 60;

      const cutoff48h =
        Math.floor(Date.now() / 1000) -
        48 * 60 * 60;

      const events =
        await database.select<PostEvent[]>(
          `
          SELECT
            account_id,
            reddit_post_id,
            COALESCE(subreddit, '') AS subreddit,
            COALESCE(title, '') AS title,
            created_utc,
            COALESCE(permalink, '') AS permalink
          FROM post_events
          WHERE created_utc >= ?
          ORDER BY created_utc DESC
          `,
          [cutoff7d]
        );

      const sessions =
        await database.select<ActivitySession[]>(
          `
          SELECT
            id,
            account_id,
            started_at,
            ended_at,
            posts_count
          FROM sessions
          WHERE ended_at >= ?
          ORDER BY ended_at DESC
          `,
          [new Date(cutoff7d * 1000).toISOString()]
        );

      const next: Record<number, ActivitySummary> = {};

      for (const account of accounts) {
        next[account.id] = {
          posts48h: 0,
          posts7d: 0,
          lastPostUtc: null,
          sessions: [],
        };
      }

      for (const event of events) {
        if (!next[event.account_id]) {
          next[event.account_id] = {
            posts48h: 0,
            posts7d: 0,
            lastPostUtc: null,
            sessions: [],
          };
        }

        const summary = next[event.account_id];
        summary.posts7d += 1;

        if (event.created_utc >= cutoff48h) {
          summary.posts48h += 1;
        }

        if (
          summary.lastPostUtc === null ||
          event.created_utc > summary.lastPostUtc
        ) {
          summary.lastPostUtc = event.created_utc;
        }
      }

      for (const session of sessions) {
        if (!next[session.account_id]) {
          next[session.account_id] = {
            posts48h: 0,
            posts7d: 0,
            lastPostUtc: null,
            sessions: [],
          };
        }

        next[session.account_id].sessions.push(session);
      }

      setActivityByAccount(next);
    } catch (error) {
      console.error(
        "Could not load activity data:",
        error
      );
    }
  }

  async function rebuildSessionsForAccount(
    database: Database,
    accountId: number,
    gapHours: number
  ) {
    const cutoff7d =
      Math.floor(Date.now() / 1000) -
      7 * 24 * 60 * 60;

    const posts =
      await database.select<PostEvent[]>(
        `
        SELECT
          account_id,
          reddit_post_id,
          COALESCE(subreddit, '') AS subreddit,
          COALESCE(title, '') AS title,
          created_utc,
          COALESCE(permalink, '') AS permalink
        FROM post_events
        WHERE account_id = ?
          AND created_utc >= ?
        ORDER BY created_utc ASC
        `,
        [accountId, cutoff7d]
      );

    await database.execute(
      `
      DELETE FROM sessions
      WHERE account_id = ?
      `,
      [accountId]
    );

    if (posts.length === 0) return;

    const gapSeconds =
      gapHours * 60 * 60;

    let sessionStart = posts[0].created_utc;
    let sessionEnd = posts[0].created_utc;
    let sessionCount = 1;
    let previousPostUtc = posts[0].created_utc;

    const saveSession = async () => {
      await database.execute(
        `
        INSERT INTO sessions (
          account_id,
          started_at,
          ended_at,
          posts_count,
          filtered_count,
          status,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [
          accountId,
          new Date(sessionStart * 1000).toISOString(),
          new Date(sessionEnd * 1000).toISOString(),
          sessionCount,
          0,
          "complete",
          new Date().toISOString(),
        ]
      );
    };

    for (let index = 1; index < posts.length; index += 1) {
      const post = posts[index];
      const gap = post.created_utc - previousPostUtc;

      if (gap > gapSeconds) {
        await saveSession();
        sessionStart = post.created_utc;
        sessionEnd = post.created_utc;
        sessionCount = 1;
      } else {
        sessionEnd = post.created_utc;
        sessionCount += 1;
      }

      previousPostUtc = post.created_utc;
    }

    await saveSession();
  }

  async function changeSessionGap(
    nextGap: number
  ) {
    if (!db) return;

    setSessionGapHours(nextGap);
    setTeamLoading(true);

    try {
      await db.execute(
        `
        INSERT INTO settings (key, value)
        VALUES ('session_gap_hours', ?)
        ON CONFLICT(key)
        DO UPDATE SET value = excluded.value
        `,
        [String(nextGap)]
      );

      for (const account of accounts) {
        await rebuildSessionsForAccount(
          db,
          account.id,
          nextGap
        );
      }

      await loadActivityData(db);
    } catch (error) {
      console.error(error);
      alert(
        `Could not change Session Gap: ${String(error)}`
      );
    } finally {
      setTeamLoading(false);
    }
  }

  async function fetchRecentPosts(
    account: Account
  ): Promise<{
    posts: PostEvent[];
    rateLimited: boolean;
    ok: boolean;
  }> {
    const username =
      account.reddit_username
        .trim()
        .replace(/^u\//i, "");

    const cutoff7d =
      Math.floor(Date.now() / 1000) -
      7 * 24 * 60 * 60;

    const collected: PostEvent[] = [];
    let after: string | null = null;

    for (let page = 0; page < 5; page += 1) {
      const afterPart = after
        ? `&after=${encodeURIComponent(after)}`
        : "";

      const url =
        `https://www.reddit.com/user/${encodeURIComponent(
          username
        )}/submitted.json?limit=100&raw_json=1${afterPart}`;

      const response =
        await fetch(url, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
        });

      if (response.status === 429) {
        return {
          posts: collected,
          rateLimited: true,
          ok: false,
        };
      }

      if (!response.ok) {
        return {
          posts: collected,
          rateLimited: false,
          ok: false,
        };
      }

      const payload = await response.json();
      const children = payload?.data?.children ?? [];

      let reachedCutoff = false;

      for (const child of children) {
        const data = child?.data;
        const createdUtc = Number(data?.created_utc || 0);

        if (!createdUtc) continue;

        if (createdUtc < cutoff7d) {
          reachedCutoff = true;
          continue;
        }

        collected.push({
          account_id: account.id,
          reddit_post_id: String(data?.id || data?.name || ""),
          subreddit: String(data?.subreddit || ""),
          title: String(data?.title || ""),
          created_utc: createdUtc,
          permalink: String(data?.permalink || ""),
        });
      }

      after = payload?.data?.after ?? null;

      if (!after || reachedCutoff || children.length === 0) {
        break;
      }

      await new Promise((resolve) =>
        setTimeout(resolve, 400)
      );
    }

    return {
      posts: collected,
      rateLimited: false,
      ok: true,
    };
  }

  async function saveActivity(
    account: Account,
    posts: PostEvent[]
  ) {
    if (!db) return;

    await db.execute(
      `
      DELETE FROM post_events
      WHERE account_id = ?
      `,
      [account.id]
    );

    for (const post of posts) {
      if (!post.reddit_post_id) continue;

      await db.execute(
        `
        INSERT INTO post_events (
          account_id,
          reddit_post_id,
          subreddit,
          title,
          created_utc,
          permalink,
          fetched_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id, reddit_post_id)
        DO UPDATE SET
          subreddit = excluded.subreddit,
          title = excluded.title,
          created_utc = excluded.created_utc,
          permalink = excluded.permalink,
          fetched_at = excluded.fetched_at
        `,
        [
          account.id,
          post.reddit_post_id,
          post.subreddit,
          post.title,
          post.created_utc,
          post.permalink,
          new Date().toISOString(),
        ]
      );
    }

    await rebuildSessionsForAccount(
      db,
      account.id,
      sessionGapHours
    );

    await loadActivityData(db);
  }

  async function addWorker() {
    if (!db) {
      alert(
        "Database is not connected yet."
      );
      return;
    }

    const name =
      newWorkerName.trim();

    if (!name) {
      alert(
        "Enter worker name."
      );
      return;
    }

    try {
      setTeamLoading(true);

      await db.execute(
        `
        INSERT INTO workers (
          name,
          created_at
        )
        VALUES (?, ?)
        `,
        [
          name,
          new Date().toISOString(),
        ]
      );

      setNewWorkerName("");

      await loadWorkers(db);
    } catch (error) {
      console.error(error);

      alert(
        `Could not add worker: ${String(
          error
        )}`
      );
    } finally {
      setTeamLoading(false);
    }
  }

  async function deleteWorker(
    worker: Worker
  ) {
    if (!db) return;

    const confirmed =
      confirm(
        `Delete worker "${worker.name}"?`
      );

    if (!confirmed) return;

    try {
      setTeamLoading(true);

      const accountRows =
        await db.select<CountRow[]>(
          `
          SELECT COUNT(*) AS count
          FROM accounts
          WHERE worker_id = ?
          `,
          [worker.id]
        );

      const accountCount =
        Number(
          accountRows[0]?.count || 0
        );

      if (accountCount > 0) {
        alert(
          `This worker still has ${accountCount} account(s). Remove or move the accounts first.`
        );

        return;
      }

      await db.execute(
        `
        DELETE FROM workers
        WHERE id = ?
        `,
        [worker.id]
      );

      await loadWorkers(db);
    } catch (error) {
      console.error(error);

      alert(
        `Could not delete worker: ${String(
          error
        )}`
      );
    } finally {
      setTeamLoading(false);
    }
  }

  async function addAccount(
    workerId: number,
    label: string,
    redditUsername: string,
    multiloginProfileId: string
  ) {
    if (!db) {
      alert("Database is not connected yet.");
      return false;
    }

    const cleanLabel = label.trim();
    const cleanUsername = redditUsername
      .trim()
      .replace(/^u\//i, "");
    const cleanProfileId =
      multiloginProfileId.trim();

    if (!cleanLabel) {
      alert("Enter account label.");
      return false;
    }

    if (!cleanUsername) {
      alert("Enter Reddit username.");
      return false;
    }

    try {
      setTeamLoading(true);

      await db.execute(
        `
        INSERT INTO accounts (
          worker_id,
          label,
          reddit_username,
          multilogin_profile_id,
          status,
          last_checked_at,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [
          workerId,
          cleanLabel,
          cleanUsername,
          cleanProfileId || null,
          "unchecked",
          null,
          new Date().toISOString(),
        ]
      );

      await Promise.all([
        loadAccounts(db),
        loadDashboardCounts(db),
      ]);

      return true;
    } catch (error) {
      console.error(error);
      alert(
        `Could not add account: ${String(error)}`
      );
      return false;
    } finally {
      setTeamLoading(false);
    }
  }

  async function checkAccount(
    account: Account
  ): Promise<string> {
    if (!db) {
      alert(
        "Database is not connected yet."
      );
      return "error";
    }

    setCheckingAccountIds(
      (current) => [
        ...current,
        account.id,
      ]
    );

    const username =
      account.reddit_username
        .trim()
        .replace(/^u\//i, "");

    let nextStatus = "unknown";

    try {
      const aboutUrl =
        `https://www.reddit.com/user/${encodeURIComponent(
          username
        )}/about.json`;

      const response =
        await fetch(aboutUrl, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
        });

      if (response.status === 429) {
        nextStatus = "rate_limited";
      } else if (response.ok) {
        const payload = await response.json();
        const data = payload?.data ?? {};

        nextStatus =
          data?.is_suspended === true
            ? "suspended"
            : "active";
      } else if (
        response.status === 404 ||
        response.status === 403
      ) {
        const profileUrl =
          `https://www.reddit.com/user/${encodeURIComponent(
            username
          )}/`;

        const profileResponse =
          await fetch(profileUrl, {
            method: "GET",
          });

        const html =
          (
            await profileResponse.text()
          ).toLowerCase();

        if (
          html.includes(
            "this account has been banned"
          ) ||
          html.includes(
            "this account has been suspended"
          )
        ) {
          nextStatus = "suspended";
        } else if (
          profileResponse.status === 404 ||
          html.includes("page not found") ||
          html.includes(
            "nobody on reddit goes by that name"
          )
        ) {
          nextStatus = "unavailable";
        } else if (profileResponse.ok) {
          nextStatus = "active";
        } else {
          nextStatus = "unknown";
        }
      }

      const checkedAt =
        new Date().toISOString();

      await db.execute(
        `
        UPDATE accounts
        SET
          status = ?,
          last_checked_at = ?
        WHERE id = ?
        `,
        [
          nextStatus,
          checkedAt,
          account.id,
        ]
      );

      if (
        nextStatus !== "suspended" &&
        nextStatus !== "unavailable" &&
        nextStatus !== "rate_limited"
      ) {
        const activityResult =
          await fetchRecentPosts(account);

        if (activityResult.rateLimited) {
          await loadAccounts(db);
          return "rate_limited";
        }

        if (activityResult.ok) {
          await saveActivity(
            account,
            activityResult.posts
          );
        }
      }

      await loadAccounts(db);
      return nextStatus;
    } catch (error) {
      console.error(
        "Account check failed:",
        error
      );

      const checkedAt =
        new Date().toISOString();

      try {
        await db.execute(
          `
          UPDATE accounts
          SET
            status = ?,
            last_checked_at = ?
          WHERE id = ?
          `,
          [
            "check_failed",
            checkedAt,
            account.id,
          ]
        );

        await loadAccounts(db);
      } catch (databaseError) {
        console.error(databaseError);
      }

      return "check_failed";
    } finally {
      setCheckingAccountIds(
        (current) =>
          current.filter(
            (id) => id !== account.id
          )
      );
    }
  }

  async function runCheckAll() {
    if (!db) return;

    if (
      accounts.length ===
      0
    ) {
      alert(
        "There are no accounts to check yet."
      );
      return;
    }

    setRunCheckLoading(
      true
    );

    try {
      for (
        let index = 0;
        index <
        accounts.length;
        index += 1
      ) {
        const account =
          accounts[index];

        const result =
          await checkAccount(
            account
          );

        if (
          result ===
          "rate_limited"
        ) {
          alert(
            "Reddit returned HTTP 429. RUN CHECK stopped."
          );
          break;
        }

        if (
          index <
          accounts.length -
            1
        ) {
          await new Promise(
            (resolve) =>
              setTimeout(
                resolve,
                1000
              )
          );
        }
      }
    } finally {
      setRunCheckLoading(
        false
      );
    }
  }

  async function deleteAccount(
    account: Account
  ) {
    if (!db) return;

    const confirmed = confirm(
      `Delete account "${account.label}" (u/${account.reddit_username})?`
    );

    if (!confirmed) return;

    try {
      setTeamLoading(true);

      await db.execute(
        `
        DELETE FROM post_events
        WHERE account_id = ?
        `,
        [account.id]
      );

      await db.execute(
        `
        DELETE FROM sessions
        WHERE account_id = ?
        `,
        [account.id]
      );

      await db.execute(
        `
        DELETE FROM accounts
        WHERE id = ?
        `,
        [account.id]
      );

      await Promise.all([
        loadAccounts(db),
        loadDashboardCounts(db),
        loadActivityData(db),
      ]);
    } catch (error) {
      console.error(error);
      alert(
        `Could not delete account: ${String(error)}`
      );
    } finally {
      setTeamLoading(false);
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            R
          </div>

          <div>
            <div className="brand-title">
              REDDIT OPS
            </div>

            <div className="brand-subtitle">
              Control Center
            </div>
          </div>
        </div>

        <nav className="nav">
          {menu.map((item) => (
            <button
              key={item.id}
              className={
                page === item.id
                  ? "nav-button active"
                  : "nav-button"
              }
              onClick={() =>
                setPage(item.id)
              }
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          Reddit Ops v0.5
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <div className="eyebrow">
              REDDIT OPERATIONS
            </div>

            <h1>
              {
                menu.find(
                  (item) =>
                    item.id === page
                )?.label
              }
            </h1>
          </div>

          <div
            className="status-badge"
            style={{
              color: dbConnected
                ? "#9cd8af"
                : "#d7b77b",

              borderColor:
                dbConnected
                  ? "#315143"
                  : "#59482d",

              background:
                dbConnected
                  ? "#13291f"
                  : "#2b2417",
            }}
          >
            {dbConnected
              ? "DATABASE READY"
              : "LOCAL"}
          </div>
        </header>

        <section className="content">
          {page ===
            "dashboard" && (
            <>
              <div className="hero-card">
                <div>
                  <div className="section-label">
                    OVERVIEW
                  </div>

                  <h2>
                    Welcome to Reddit Ops
                  </h2>

                  <p>
                    Your main workspace
                    for posting, team
                    monitoring, subreddit
                    research and reporting.
                  </p>
                </div>

                <div
                  className="hero-status"
                  style={{
                    color: dbConnected
                      ? "#a8e0b9"
                      : "#e0c48b",

                    borderColor:
                      dbConnected
                        ? "#365847"
                        : "#5f4c2e",

                    background:
                      dbConnected
                        ? "#12291f"
                        : "#292217",
                  }}
                >
                  {dbConnected
                    ? "READY"
                    : "SETUP"}
                </div>
              </div>

              <div className="stats-grid">
                <div className="stat-card">
                  <span>
                    Accounts
                  </span>

                  <strong>
                    {accountsCount}
                  </strong>

                  <small>
                    Connected Reddit
                    accounts
                  </small>
                </div>

                <div className="stat-card">
                  <span>
                    Team
                  </span>

                  <strong>
                    {workers.length}
                  </strong>

                  <small>
                    Workers added
                  </small>
                </div>

                <div className="stat-card">
                  <span>
                    Subreddits
                  </span>

                  <strong>
                    {subredditsCount}
                  </strong>

                  <small>
                    Imported database
                  </small>
                </div>

                <div className="stat-card">
                  <span>
                    Queue
                  </span>

                  <strong>
                    {queueCount}
                  </strong>

                  <small>
                    Prepared posts
                  </small>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <div>
                    <div className="section-label">
                      DATABASE
                    </div>

                    <h3>
                      Local storage
                    </h3>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems:
                      "center",
                    gap: "14px",
                    marginTop: "14px",
                    padding: "14px",
                    border:
                      "1px solid #1b2b34",
                    borderRadius:
                      "10px",
                    background:
                      "#091219",
                  }}
                >
                  <div
                    style={{
                      flex: 1,
                    }}
                  >
                    <div
                      style={{
                        fontSize:
                          "10px",
                        fontWeight:
                          900,
                      }}
                    >
                      {dbStatus}
                    </div>

                    <div
                      style={{
                        marginTop:
                          "4px",
                        color:
                          "#617681",
                        fontSize:
                          "9px",
                      }}
                    >
                      sqlite:reddit-ops.db
                    </div>

                    {dbError && (
                      <div
                        style={{
                          marginTop:
                            "7px",
                          color:
                            "#e99797",
                          fontSize:
                            "9px",
                        }}
                      >
                        {dbError}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={
                      initDatabase
                    }
                    disabled={
                      dbConnected
                    }
                    style={{
                      height: "38px",
                      padding:
                        "0 14px",
                      border:
                        "1px solid #38584a",
                      borderRadius:
                        "9px",
                      background:
                        dbConnected
                          ? "#17241e"
                          : "#183326",
                      color:
                        "#a9dfbb",
                      fontSize:
                        "9px",
                      fontWeight:
                        900,
                      cursor:
                        dbConnected
                          ? "default"
                          : "pointer",
                    }}
                  >
                    {dbConnected
                      ? "CONNECTED"
                      : "CONNECT DATABASE"}
                  </button>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <div>
                    <div className="section-label">
                      NEXT STEPS
                    </div>

                    <h3>
                      Project setup
                    </h3>
                  </div>
                </div>

                <div className="checklist">
                  <div className="check-item done">
                    <span>1</span>
                    Desktop application
                    created
                  </div>

                  <div
                    className={
                      dbConnected
                        ? "check-item done"
                        : "check-item"
                    }
                  >
                    <span>2</span>
                    Connect SQLite
                    database
                  </div>

                  <div className="check-item">
                    <span>3</span>
                    Import TABLE data
                  </div>

                  <div
                    className={
                      accounts.length > 0
                        ? "check-item done"
                        : "check-item"
                    }
                  >
                    <span>4</span>
                    Add Team accounts
                  </div>

                  <div className="check-item">
                    <span>5</span>
                    Connect Google Sheets
                  </div>
                </div>
              </div>
            </>
          )}

          {page === "mywork" && (
            <EmptyPage
              title="My Work"
              text="Your personal posting workspace will be here."
            />
          )}

          {page === "team" && (
            <TeamPage
              workers={workers}
              accounts={accounts}
              newWorkerName={
                newWorkerName
              }
              setNewWorkerName={
                setNewWorkerName
              }
              addWorker={addWorker}
              deleteWorker={
                deleteWorker
              }
              addAccount={addAccount}
              deleteAccount={
                deleteAccount
              }
              checkAccount={
                checkAccount
              }
              runCheckAll={
                runCheckAll
              }
              checkingAccountIds={
                checkingAccountIds
              }
              runCheckLoading={
                runCheckLoading
              }
              sessionGapHours={
                sessionGapHours
              }
              changeSessionGap={
                changeSessionGap
              }
              activityByAccount={
                activityByAccount
              }
              loading={
                teamLoading
              }
              dbConnected={
                dbConnected
              }
            />
          )}

          {page === "table" && (
            <EmptyPage
              title="Table"
              text="Your subreddit database will be imported here."
            />
          )}

          {page ===
            "settings" && (
            <EmptyPage
              title="Settings"
              text="Multilogin, Google Sheets and application settings will be here."
            />
          )}
        </section>
      </main>
    </div>
  );
}

function TeamPage({
  workers,
  accounts,
  newWorkerName,
  setNewWorkerName,
  addWorker,
  deleteWorker,
  addAccount,
  deleteAccount,
  checkAccount,
  runCheckAll,
  checkingAccountIds,
  runCheckLoading,
  sessionGapHours,
  changeSessionGap,
  activityByAccount,
  loading,
  dbConnected,
}: {
  workers: Worker[];
  accounts: Account[];
  newWorkerName: string;
  setNewWorkerName: (
    value: string
  ) => void;
  addWorker: () => void;
  deleteWorker: (
    worker: Worker
  ) => void;
  addAccount: (
    workerId: number,
    label: string,
    redditUsername: string,
    multiloginProfileId: string
  ) => Promise<boolean>;
  deleteAccount: (
    account: Account
  ) => void;
  checkAccount: (
    account: Account
  ) => Promise<string>;
  runCheckAll: () => void;
  checkingAccountIds: number[];
  runCheckLoading: boolean;
  sessionGapHours: number;
  changeSessionGap: (
    nextGap: number
  ) => void;
  activityByAccount: Record<number, ActivitySummary>;
  loading: boolean;
  dbConnected: boolean;
}) {
  const [openWorkerId, setOpenWorkerId] =
    useState<number | null>(null);

  const [accountLabel, setAccountLabel] =
    useState("");

  const [redditUsername, setRedditUsername] =
    useState("");

  const [
    multiloginProfileId,
    setMultiloginProfileId,
  ] = useState("");

  const groupedAccounts = useMemo(() => {
    const map = new Map<number, Account[]>();

    workers.forEach((worker) => {
      map.set(worker.id, []);
    });

    accounts.forEach((account) => {
      if (
        account.worker_id !== null &&
        map.has(account.worker_id)
      ) {
        map.get(account.worker_id)?.push(account);
      }
    });

    return map;
  }, [workers, accounts]);

  function resetAccountForm() {
    setAccountLabel("");
    setRedditUsername("");
    setMultiloginProfileId("");
  }

  function toggleAccountForm(
    workerId: number
  ) {
    if (openWorkerId === workerId) {
      setOpenWorkerId(null);
      resetAccountForm();
      return;
    }

    setOpenWorkerId(workerId);
    resetAccountForm();
  }

  async function submitAccount(
    workerId: number
  ) {
    const saved = await addAccount(
      workerId,
      accountLabel,
      redditUsername,
      multiloginProfileId
    );

    if (saved) {
      resetAccountForm();
      setOpenWorkerId(null);
    }
  }

  return (
    <>
      <div className="hero-card">
        <div>
          <div className="section-label">
            TEAM ACTIVITY
          </div>

          <h2>
            Workers & Accounts
          </h2>

          <p>
            Check public Reddit activity,
            group posts into sessions and
            keep the latest results locally.
          </p>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            flexWrap: "wrap",
            justifyContent: "flex-end",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "7px",
              padding: "8px 10px",
              border: "1px solid #294139",
              borderRadius: "9px",
              background: "#101f1a",
            }}
          >
            <span
              style={{
                color: "#6f8d7b",
                fontSize: "8px",
                fontWeight: 900,
              }}
            >
              SESSION GAP
            </span>

            <select
              value={sessionGapHours}
              onChange={(event) =>
                void changeSessionGap(
                  Number(event.target.value)
                )
              }
              disabled={loading || runCheckLoading}
              style={{
                height: "28px",
                border: "1px solid #38584a",
                borderRadius: "7px",
                background: "#13291f",
                color: "#a9dfbb",
                fontSize: "8px",
                fontWeight: 900,
                padding: "0 7px",
              }}
            >
              {[2, 3, 4, 6, 8].map((hours) => (
                <option
                  key={hours}
                  value={hours}
                >
                  {hours}H
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={() =>
              void runCheckAll()
            }
            disabled={
              runCheckLoading ||
              accounts.length === 0
            }
            style={{
              ...primaryButtonStyle,
              minWidth: "116px",
              opacity:
                runCheckLoading ||
                accounts.length === 0
                  ? 0.55
                  : 1,
            }}
          >
            {runCheckLoading
              ? "CHECKING..."
              : "▶ RUN CHECK"}
          </button>

          <div className="hero-status">
            {workers.length} WORKERS /{" "}
            {accounts.length} ACCOUNTS
          </div>
        </div>
      </div>

      <div
        className="panel"
        style={{ marginTop: "10px" }}
      >
        <div className="panel-header">
          <div>
            <div className="section-label">
              ADD WORKER
            </div>

            <h3>
              New team member
            </h3>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: "8px",
            marginTop: "14px",
          }}
        >
          <input
            value={newWorkerName}
            onChange={(event) =>
              setNewWorkerName(
                event.target.value
              )
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void addWorker();
              }
            }}
            placeholder="Worker name..."
            disabled={!dbConnected || loading}
            style={inputStyle}
          />

          <button
            onClick={() =>
              void addWorker()
            }
            disabled={!dbConnected || loading}
            style={{
              ...primaryButtonStyle,
              minWidth: "130px",
              opacity:
                dbConnected && !loading
                  ? 1
                  : 0.5,
            }}
          >
            {loading
              ? "SAVING..."
              : "+ ADD WORKER"}
          </button>
        </div>
      </div>

      <div
        className="panel"
        style={{ marginTop: "10px" }}
      >
        <div className="panel-header">
          <div>
            <div className="section-label">
              TEAM
            </div>

            <h3>
              Current workers
            </h3>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gap: "10px",
            marginTop: "14px",
          }}
        >
          {workers.length === 0 && (
            <div style={emptyBoxStyle}>
              No workers yet. Add your first
              team member above.
            </div>
          )}

          {workers.map((worker) => {
            const workerAccounts =
              groupedAccounts.get(worker.id) || [];

            const accountFormOpen =
              openWorkerId === worker.id;

            return (
              <div
                key={worker.id}
                style={{
                  border: "1px solid #1b2b34",
                  borderRadius: "12px",
                  background: "#091219",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    minHeight: "64px",
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "11px 12px",
                  }}
                >
                  <div
                    style={{
                      width: "38px",
                      height: "38px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: "1px solid #2a424d",
                      borderRadius: "10px",
                      background: "#11212a",
                      color: "#a9d5e4",
                      fontWeight: 900,
                      fontSize: "13px",
                    }}
                  >
                    {worker.name
                      .slice(0, 1)
                      .toUpperCase()}
                  </div>

                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        fontSize: "11px",
                        fontWeight: 900,
                      }}
                    >
                      {worker.name}
                    </div>

                    <div
                      style={{
                        marginTop: "3px",
                        color: "#536a76",
                        fontSize: "8px",
                      }}
                    >
                      Worker ID #{worker.id}
                      {" • "}
                      {workerAccounts.length} account(s)
                    </div>
                  </div>

                  <button
                    onClick={() =>
                      toggleAccountForm(worker.id)
                    }
                    disabled={loading}
                    style={{
                      ...primaryButtonStyle,
                      height: "34px",
                      minWidth: "112px",
                    }}
                  >
                    {accountFormOpen
                      ? "CANCEL"
                      : "+ ADD ACCOUNT"}
                  </button>

                  <button
                    onClick={() =>
                      void deleteWorker(worker)
                    }
                    disabled={loading}
                    style={dangerButtonStyle}
                  >
                    DELETE
                  </button>
                </div>

                {accountFormOpen && (
                  <div
                    style={{
                      padding: "12px",
                      borderTop: "1px solid #1b2b34",
                      background: "#0b161d",
                    }}
                  >
                    <div
                      className="section-label"
                      style={{ marginBottom: "9px" }}
                    >
                      NEW REDDIT ACCOUNT
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "1fr 1fr 1fr auto",
                        gap: "8px",
                      }}
                    >
                      <input
                        value={accountLabel}
                        onChange={(event) =>
                          setAccountLabel(
                            event.target.value
                          )
                        }
                        placeholder="Label, e.g. Azz 7 Angel"
                        disabled={loading}
                        style={inputStyle}
                      />

                      <input
                        value={redditUsername}
                        onChange={(event) =>
                          setRedditUsername(
                            event.target.value
                          )
                        }
                        placeholder="Reddit username"
                        disabled={loading}
                        style={inputStyle}
                      />

                      <input
                        value={multiloginProfileId}
                        onChange={(event) =>
                          setMultiloginProfileId(
                            event.target.value
                          )
                        }
                        placeholder="Multilogin Profile ID (optional)"
                        disabled={loading}
                        style={inputStyle}
                      />

                      <button
                        onClick={() =>
                          void submitAccount(worker.id)
                        }
                        disabled={loading}
                        style={{
                          ...primaryButtonStyle,
                          minWidth: "100px",
                        }}
                      >
                        SAVE
                      </button>
                    </div>
                  </div>
                )}

                <div
                  style={{
                    borderTop: "1px solid #1b2b34",
                    padding:
                      workerAccounts.length > 0
                        ? "8px 12px 12px"
                        : "10px 12px",
                  }}
                >
                  {workerAccounts.length === 0 ? (
                    <div
                      style={{
                        color: "#536a76",
                        fontSize: "9px",
                      }}
                    >
                      No Reddit accounts assigned yet.
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "grid",
                        gap: "8px",
                      }}
                    >
                      {workerAccounts.map((account) => {
                        const activity =
                          activityByAccount[account.id] || {
                            posts48h: 0,
                            posts7d: 0,
                            lastPostUtc: null,
                            sessions: [],
                          };

                        return (
                          <div
                            key={account.id}
                            style={{
                              border: "1px solid #1a2c35",
                              borderRadius: "9px",
                              background: "#0c1820",
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                minHeight: "62px",
                                display: "flex",
                                alignItems: "center",
                                gap: "10px",
                                padding: "9px 10px",
                              }}
                            >
                              <div
                                style={{
                                  width: "32px",
                                  height: "32px",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  borderRadius: "9px",
                                  background: "#162832",
                                  color: "#86b9cb",
                                  fontSize: "10px",
                                  fontWeight: 900,
                                }}
                              >
                                u/
                              </div>

                              <div
                                style={{
                                  flex: 1,
                                  minWidth: 150,
                                }}
                              >
                                <div
                                  style={{
                                    fontSize: "10px",
                                    fontWeight: 900,
                                  }}
                                >
                                  {account.label}
                                </div>

                                <div
                                  style={{
                                    marginTop: "3px",
                                    color: "#6a818d",
                                    fontSize: "9px",
                                  }}
                                >
                                  u/{account.reddit_username}
                                </div>
                              </div>

                              <MetricBox
                                label="POSTS 48H"
                                value={String(activity.posts48h)}
                              />

                              <MetricBox
                                label="POSTS 7D"
                                value={String(activity.posts7d)}
                              />

                              <MetricBox
                                label="SESSIONS"
                                value={String(
                                  activity.sessions.length
                                )}
                              />

                              <MetricBox
                                label="LAST POST"
                                value={
                                  activity.lastPostUtc
                                    ? formatRelativePostTime(
                                        activity.lastPostUtc
                                      )
                                    : "—"
                                }
                              />

                              {account.multilogin_profile_id && (
                                <div
                                  style={{
                                    maxWidth: "150px",
                                    padding: "5px 8px",
                                    borderRadius: "7px",
                                    background: "#111f27",
                                    color: "#6f8793",
                                    fontSize: "8px",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                  title={account.multilogin_profile_id}
                                >
                                  MLG: {account.multilogin_profile_id}
                                </div>
                              )}

                              <div
                                style={{
                                  minWidth: "118px",
                                  textAlign: "right",
                                }}
                              >
                                <StatusBadge
                                  status={account.status}
                                />

                                <div
                                  style={{
                                    marginTop: "4px",
                                    color: "#506671",
                                    fontSize: "7px",
                                  }}
                                >
                                  {account.last_checked_at
                                    ? `Checked ${formatCheckedAt(
                                        account.last_checked_at
                                      )}`
                                    : "Never checked"}
                                </div>
                              </div>

                              <button
                                onClick={() =>
                                  void checkAccount(account)
                                }
                                disabled={
                                  loading ||
                                  runCheckLoading ||
                                  checkingAccountIds.includes(
                                    account.id
                                  )
                                }
                                style={{
                                  ...primaryButtonStyle,
                                  height: "34px",
                                  minWidth: "84px",
                                  opacity:
                                    checkingAccountIds.includes(
                                      account.id
                                    )
                                      ? 0.55
                                      : 1,
                                }}
                              >
                                {checkingAccountIds.includes(
                                  account.id
                                )
                                  ? "CHECKING"
                                  : "CHECK"}
                              </button>

                              <button
                                onClick={() =>
                                  void deleteAccount(account)
                                }
                                disabled={loading}
                                style={dangerButtonStyle}
                              >
                                DELETE
                              </button>
                            </div>

                            <div
                              style={{
                                borderTop: "1px solid #172932",
                                padding: "8px 10px 9px",
                                background: "#0a151c",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  flexWrap: "wrap",
                                }}
                              >
                                <div
                                  className="section-label"
                                  style={{
                                    marginRight: "4px",
                                  }}
                                >
                                  7D SESSIONS
                                </div>

                                {activity.sessions.length === 0 ? (
                                  <span
                                    style={{
                                      color: "#536a76",
                                      fontSize: "8px",
                                    }}
                                  >
                                    No session data yet. Run CHECK.
                                  </span>
                                ) : (
                                  activity.sessions.map(
                                    (session, index) => (
                                      <div
                                        key={session.id}
                                        style={{
                                          padding: "6px 8px",
                                          border: "1px solid #22343d",
                                          borderRadius: "8px",
                                          background: "#101d25",
                                          minWidth: "130px",
                                        }}
                                      >
                                        <div
                                          style={{
                                            color: "#a7bac3",
                                            fontSize: "8px",
                                            fontWeight: 900,
                                          }}
                                        >
                                          Session #{
                                            activity.sessions.length -
                                            index
                                          }
                                          {" • "}
                                          {session.posts_count} posts
                                        </div>

                                        <div
                                          style={{
                                            marginTop: "3px",
                                            color: "#59717d",
                                            fontSize: "7px",
                                          }}
                                        >
                                          {formatSessionRange(
                                            session.started_at,
                                            session.ended_at
                                          )}
                                        </div>
                                      </div>
                                    )
                                  )
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

function MetricBox({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div
      style={{
        minWidth: "68px",
        padding: "6px 7px",
        border: "1px solid #20323b",
        borderRadius: "8px",
        background: "#101c23",
        textAlign: "center",
      }}
    >
      <div
        style={{
          color: "#536b76",
          fontSize: "6px",
          fontWeight: 900,
        }}
      >
        {label}
      </div>

      <div
        style={{
          marginTop: "3px",
          color: "#d7e5eb",
          fontSize: "9px",
          fontWeight: 900,
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function StatusBadge({
  status,
}: {
  status: string;
}) {
  const normalized =
    status.toLowerCase();

  const config =
    normalized === "active"
      ? {
          label: "ACTIVE",
          background:
            "#13291f",
          color: "#9cd8af",
          border: "#315143",
        }
      : normalized ===
          "suspended"
        ? {
            label:
              "SUSPENDED",
            background:
              "#2b1a1d",
            color:
              "#e39a9f",
            border:
              "#533236",
          }
        : normalized ===
            "unavailable"
          ? {
              label:
                "UNAVAILABLE",
              background:
                "#2b2417",
              color:
                "#d7b77b",
              border:
                "#59482d",
            }
          : normalized ===
              "rate_limited"
            ? {
                label:
                  "RATE LIMITED",
                background:
                  "#2b2417",
                color:
                  "#e1bd78",
                border:
                  "#604c2c",
              }
            : normalized ===
                "check_failed"
              ? {
                  label:
                    "CHECK FAILED",
                  background:
                    "#261c24",
                  color:
                    "#ca96bf",
                  border:
                    "#51384c",
                }
              : normalized ===
                  "unknown"
                ? {
                    label:
                      "UNKNOWN",
                    background:
                      "#1d232a",
                    color:
                      "#a4adb5",
                    border:
                      "#3b444d",
                  }
                : {
                    label:
                      "UNCHECKED",
                    background:
                      "#14212a",
                    color:
                      "#79909c",
                    border:
                      "#2a3c46",
                  };

  return (
    <span
      style={{
        display:
          "inline-flex",
        alignItems:
          "center",
        justifyContent:
          "center",
        minHeight:
          "24px",
        padding:
          "0 8px",
        border:
          `1px solid ${config.border}`,
        borderRadius:
          "999px",
        background:
          config.background,
        color:
          config.color,
        fontSize:
          "7px",
        fontWeight:
          900,
        whiteSpace:
          "nowrap",
      }}
    >
      {config.label}
    </span>
  );
}

function formatRelativePostTime(
  createdUtc: number
) {
  const diffSeconds = Math.max(
    0,
    Math.floor(Date.now() / 1000) - createdUtc
  );

  if (diffSeconds < 60) return "now";

  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;

  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function formatSessionRange(
  startedAt: string,
  endedAt: string
) {
  const start = new Date(startedAt);
  const end = new Date(endedAt);

  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime())
  ) {
    return `${startedAt} → ${endedAt}`;
  }

  const date = start.toLocaleDateString();
  const startTime = start.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const endTime = end.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  return `${date} • ${startTime}–${endTime}`;
}

function formatCheckedAt(
  value: string
) {
  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return value;
  }

  return date.toLocaleString();
}

const inputStyle = {
  width: "100%",
  height: "42px",
  padding: "0 13px",
  border:
    "1px solid #263944",
  borderRadius: "9px",
  outline: "none",
  background: "#091219",
  color: "#edf6fa",
  fontSize: "11px",
} as const;

const primaryButtonStyle = {
  height: "42px",
  padding: "0 14px",
  border:
    "1px solid #38584a",
  borderRadius: "9px",
  background: "#183326",
  color: "#a9dfbb",
  fontSize: "8px",
  fontWeight: 900,
  cursor: "pointer",
} as const;

const dangerButtonStyle = {
  height: "34px",
  padding: "0 11px",
  border:
    "1px solid #533236",
  borderRadius: "8px",
  background: "#2b1a1d",
  color: "#d9949a",
  fontSize: "8px",
  fontWeight: 900,
  cursor: "pointer",
} as const;

const emptyBoxStyle = {
  minHeight: "90px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border:
    "1px dashed #243640",
  borderRadius: "10px",
  color: "#5f7480",
  fontSize: "10px",
} as const;

function EmptyPage({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  return (
    <div className="empty-page">
      <div className="empty-icon">
        +
      </div>

      <h2>{title}</h2>

      <p>{text}</p>
    </div>
  );
}

export default App;