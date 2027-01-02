"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CHANNEL_GROUPS, isInChannel, isReportedPriceError, type ChannelId, type LiveDeal } from "@/lib/channels";
import { SOURCES } from "@/lib/config";
import type { FlipCheck } from "@/lib/flipCheck";
import { isPushSupported, pushSubscription, turnOffPush, turnOnPush } from "@/lib/pushClient";
import styles from "./LiveDeals.module.css";

type SourceResult = { name: string; label: string; ok: boolean; error?: string; count: number };
type Snapshot = { fetchedAt: string; deals: LiveDeal[]; results: SourceResult[]; flipError: string | null; timerAt: string | null };

const REFRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const READ_KEY = "deal-finder:live-read";
const HIDDEN_KEY = "deal-finder:dismissed"; // shared with the main feed
const ALERTS_KEY = "deal-finder:live-alerts";
const MAX_HIDDEN = 2000;
const MAX_POPUPS = 3;
const TIMER_LATE_MS = 20 * 60_000;
const ALL_CHANNELS = CHANNEL_GROUPS.flatMap((g) => g.channels);

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing: it just won't persist.
  }
}

function ago(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

const dollars = (n: number) => (n < 0 ? `-$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`);
function sourceLabel(deal: LiveDeal): string {
  if (deal.source === "x") return "X (Twitter)";
  if (deal.source === "bluesky" && deal.creator) return `${deal.creator} on Bluesky`;
  return SOURCES.find((s) => s.name === deal.source)?.label ?? deal.source;
}
const safeLink = (url: string) => (/^https?:\/\//i.test(url) ? url : undefined);

let audio: AudioContext | null = null;
function ping() {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.12, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.35);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.35);
  } catch {
    // No audio available.
  }
}

function announce(deals: LiveDeal[], pushIsOn: boolean) {
  ping();
  if (pushIsOn) return; // the push alert already shows a pop-up
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  for (const deal of deals.slice(0, MAX_POPUPS)) {
    const profit = deal.flip?.isFlip ? deal.flip.estimatedProfitDollars : null;
    try {
      const popup = new Notification(
        profit != null ? `Possible flip: about ${dollars(profit)} profit` : "Price error or 80%+ off",
        { body: deal.title, tag: deal.id }
      );
      popup.onclick = () => {
        window.focus();
        const link = safeLink(deal.link);
        if (link) window.open(link, "_blank", "noopener");
      };
    } catch {
      // Android Chrome only allows these from a service worker; the sound still plays.
    }
  }
}

export default function LiveDeals() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [channel, setChannel] = useState<ChannelId>("flips");
  const [read, setRead] = useState<Partial<Record<ChannelId, string>>>({});
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [checks, setChecks] = useState<Record<string, FlipCheck>>({});
  const [alertsOn, setAlertsOn] = useState(false);
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<"channels" | "sources" | "alerts" | null>(null);
  const [alertState, setAlertState] = useState<{ busy?: boolean; message?: string }>({});
  const [now, setNow] = useState(0);
  const [nextAt, setNextAt] = useState(0);
  // Where the NEW line sits: the read marker as it was on opening the channel.
  const [divider, setDivider] = useState<string | null>(null);

  const announced = useRef<Set<string> | null>(null);
  const alertsRef = useRef(false);
  const pushRef = useRef(false);
  const busy = useRef(false);
  const feedRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  const load = useCallback(async (manual = false) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    let wait = REFRESH_MS;
    try {
      const res = await fetch(`/api/live${manual ? "?manual=1" : ""}`, { cache: "no-store" });
      if (res.redirected) throw new Error("You've been signed out. Reload the page to sign in again.");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `Request failed: ${res.status}`);
      const next = json as Snapshot;

      const worthAlert = next.deals.filter((d) => d.flip?.isFlip || d.isLikelyPriceError);
      if (announced.current) {
        const fresh = worthAlert.filter((d) => !announced.current!.has(d.id));
        if (fresh.length > 0 && alertsRef.current) announce(fresh, pushRef.current);
      }
      announced.current = new Set([...(announced.current ?? []), ...worthAlert.map((d) => d.id)]);

      setSnapshot(next);
      setError(null);
      // A first visit starts with everything read, not 500 unread deals.
      setRead((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const start = Object.fromEntries(ALL_CHANNELS.map((c) => [c.id, next.fetchedAt]));
        store(READ_KEY, start);
        return start;
      });
    } catch (err) {
      setError((err as Error).message);
      wait = RETRY_MS;
    } finally {
      busy.current = false;
      setLoading(false);
      setNow(Date.now());
      setNextAt(Date.now() + wait);
    }
  }, []);

  useEffect(() => {
    // Browser-only state has to be read after hydration.
    const storedRead = readStored<Partial<Record<ChannelId, string>>>(READ_KEY, {});
    const alerts = readStored(ALERTS_KEY, false);
    alertsRef.current = alerts;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRead(storedRead);
    setDivider(storedRead.flips ?? null);
    setHidden(new Set(readStored<string[]>(HIDDEN_KEY, [])));
    setAlertsOn(alerts);
    pushSubscription().then((sub) => {
      pushRef.current = sub !== null;
    });
    load();
  }, [load]);

  // One clock drives the countdown and the refresh. Comparing against a
  // deadline means a throttled background tab or a laptop waking from sleep
  // catches up on its next tick.
  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
      if (nextAt && Date.now() >= nextAt) load();
    };
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [nextAt, load]);

  const deals = useMemo(
    () =>
      (snapshot?.deals ?? [])
        .filter((d) => !hidden.has(d.id))
        .map((d) => (checks[d.id] ? { ...d, flip: checks[d.id] } : d)),
    [snapshot, hidden, checks]
  );

  const unread = useMemo(() => {
    const counts: Partial<Record<ChannelId, number>> = {};
    for (const c of ALL_CHANNELS) {
      const since = read[c.id] ?? "";
      counts[c.id] = deals.filter((d) => d.firstSeenAt > since && isInChannel(d, c.id)).length;
    }
    return counts;
  }, [deals, read]);

  const messages = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return deals
      .filter((d) => isInChannel(d, channel) && words.every((w) => d.title.toLowerCase().includes(w)))
      .reverse(); // newest at the bottom
  }, [deals, channel, search]);

  const markRead = useCallback((id: ChannelId, at: string | undefined) => {
    if (!at) return;
    setRead((prev) => {
      if ((prev[id] ?? "") >= at) return prev;
      const next = { ...prev, [id]: at };
      store(READ_KEY, next);
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (feed && atBottom.current) feed.scrollTop = feed.scrollHeight;
  }, [messages]);

  function onScroll() {
    const feed = feedRef.current;
    if (!feed) return;
    atBottom.current = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
    if (atBottom.current && unread[channel]) markRead(channel, snapshot?.fetchedAt);
  }

  function jumpToNewest() {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
    atBottom.current = true;
    markRead(channel, snapshot?.fetchedAt);
  }

  function openChannel(id: ChannelId) {
    markRead(channel, snapshot?.fetchedAt);
    setDivider(read[id] ?? null);
    atBottom.current = true;
    setChannel(id);
    markRead(id, snapshot?.fetchedAt);
    setPanel(null);
  }

  function hide(id: string) {
    setHidden((prev) => {
      const next = new Set(prev).add(id);
      store(HIDDEN_KEY, [...next].slice(-MAX_HIDDEN));
      return next;
    });
  }

  async function toggleAlerts() {
    const on = !alertsOn;
    setAlertState({ busy: true });
    let message: string;
    try {
      if (on) {
        ping(); // also unlocks sound, which browsers block until a click
        if (isPushSupported()) {
          await turnOnPush();
          pushRef.current = true;
          message = "On. A test alert is on its way to this device.";
        } else {
          message = "Sound only for now, while this page is open. On an iPhone, follow the steps below to get pop-ups.";
        }
      } else {
        await turnOffPush();
        pushRef.current = false;
        message = "Alerts are off for this device.";
      }
    } catch (err) {
      setAlertState({ message: `That didn't work: ${(err as Error).message}` });
      return;
    }
    alertsRef.current = on;
    setAlertsOn(on);
    store(ALERTS_KEY, on);
    setAlertState({ message });
  }

  const timerOn = snapshot?.timerAt != null && now - new Date(snapshot.timerAt).getTime() < TIMER_LATE_MS;
  const current = ALL_CHANNELS.find((c) => c.id === channel)!;
  const secondsLeft = Math.max(0, Math.ceil((nextAt - now) / 1000));
  const countdown = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
  const online = snapshot?.results.filter((r) => r.ok) ?? [];
  const offline = snapshot?.results.filter((r) => !r.ok) ?? [];
  const dividerAt = divider ? messages.findIndex((d) => d.firstSeenAt > divider) : -1;

  return (
    <div className={styles.app}>
      {panel && <button className={styles.scrim} aria-label="Close panel" onClick={() => setPanel(null)} />}

      <nav className={`${styles.channels} ${panel === "channels" ? styles.open : ""}`} aria-label="Channels">
        {CHANNEL_GROUPS.map((group) => (
          <div key={group.label}>
            <h2 className={styles.groupLabel}>{group.label}</h2>
            {group.channels.map((c) => {
              const count = unread[c.id] ?? 0;
              return (
                <button
                  key={c.id}
                  onClick={() => openChannel(c.id)}
                  aria-current={c.id === channel ? "page" : undefined}
                  className={`${styles.channel} ${count > 0 ? styles.unread : ""}`}
                >
                  <span className={styles.hash}>#</span>
                  <span className={styles.channelName}>{c.id}</span>
                  {count > 0 && (
                    <span className={styles.badge} aria-label={`${count} new`}>
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <section className={styles.main} aria-label={`#${channel}`}>
        <header className={styles.topbar}>
          <button className={styles.menu} onClick={() => setPanel("channels")} aria-label="Show channels">
            ☰
          </button>
          <h1 className={styles.title}>
            <span className={styles.hash}>#</span>
            {channel}
          </h1>
          <p className={styles.about}>{current.about}</p>
          <button className={`${styles.button} ${alertsOn ? styles.on : ""}`} onClick={() => setPanel("alerts")} aria-haspopup="dialog">
            Alerts {alertsOn ? "on" : "off"}
          </button>
          <button className={`${styles.button} ${styles.sourcesToggle}`} onClick={() => setPanel("sources")}>
            Sources
          </button>
        </header>

        <div className={styles.status}>
          <span role="status">
            {loading
              ? "Checking for new deals…"
              : snapshot
                ? `Checked ${ago(snapshot.fetchedAt, now)}. Next check in ${countdown}`
                : ""}
          </span>
          <button className={styles.textButton} onClick={() => load(true)} disabled={loading}>
            Check now
          </button>
          <input
            className={styles.search}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search #${channel}`}
            aria-label={`Search #${channel}`}
          />
        </div>

        {error && <p className={styles.error}>Couldn&apos;t check for deals: {error}</p>}
        {channel === "flips" && snapshot?.flipError && (
          <p className={styles.error}>eBay checks aren&apos;t running, so flips may be missing: {snapshot.flipError}</p>
        )}

        <div className={styles.feed} ref={feedRef} onScroll={onScroll}>
          <div className={styles.spacer} />
          {messages.length === 0 && (
            <p className={styles.empty}>
              {!snapshot
                ? error
                  ? "No deals loaded yet."
                  : "Loading deals…"
                : search
                  ? "No deals here match that search."
                  : channel === "flips"
                    ? "No flips right now. Deals are checked against eBay a few at a time, so leave this open."
                    : "Nothing in this channel right now."}
            </p>
          )}
          {messages.map((deal, i) => (
            <div key={deal.id}>
              {i === dividerAt && (
                <div className={styles.divider}>
                  <span>New</span>
                </div>
              )}
              <DealMessage
                deal={deal}
                now={now}
                onHide={() => hide(deal.id)}
                onChecked={(flip) => setChecks((prev) => ({ ...prev, [deal.id]: flip }))}
              />
            </div>
          ))}
        </div>
        {(unread[channel] ?? 0) > 0 && (
          <button className={styles.jump} onClick={jumpToNewest}>
            {unread[channel]} new {unread[channel] === 1 ? "deal" : "deals"} ↓
          </button>
        )}
      </section>

      {panel === "alerts" && (
        <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="alerts-title">
          <h2 id="alerts-title">Alerts</h2>
          <p>
            Get a pop-up for new flips and posted price errors. They&apos;re {alertsOn ? "on" : "off"} for this device.
          </p>
          <div className={styles.actions}>
            <button className={alertsOn ? styles.button : styles.primary} onClick={toggleAlerts} disabled={alertState.busy}>
              {alertState.busy ? "Working…" : alertsOn ? "Turn off" : "Turn on"}
            </button>
            <button className={styles.button} onClick={() => setPanel(null)} autoFocus>
              Close
            </button>
          </div>
          <div role="status">{alertState.message && <p className={styles.note}>{alertState.message}</p>}</div>
          <h3>Checking with the page closed: {timerOn ? "on" : "off"}</h3>
          <p>
            {timerOn
              ? `The timer last ran ${ago(snapshot!.timerAt!, now)}, so alerts arrive day and night.`
              : "The timer isn't running, so new deals and alerts only come in while this page is open on one of your devices."}
          </p>
          <h3>On an iPhone</h3>
          <p>
            Open this page in Safari, tap Share, then Add to Home Screen. Open it from the new icon, log in, and turn alerts on
            there.
          </p>
        </div>
      )}

      <aside className={`${styles.sources} ${panel === "sources" ? styles.open : ""}`} aria-label="Sources">
        <h2 className={styles.groupLabel}>Working — {online.length}</h2>
        {online.map((r) => (
          <div key={r.name} className={styles.source}>
            <span className={styles.dotOn} />
            <span>{r.label}</span>
            <span className={styles.count}>{r.count}</span>
          </div>
        ))}
        {offline.length > 0 && <h2 className={styles.groupLabel}>Not responding — {offline.length}</h2>}
        {offline.map((r) => (
          <div key={r.name} className={`${styles.source} ${styles.offline}`}>
            <span className={styles.dotOff} />
            <span>
              {r.label}
              <small>{r.error}</small>
            </span>
          </div>
        ))}
      </aside>
    </div>
  );
}

function DealMessage({
  deal,
  now,
  onHide,
  onChecked,
}: {
  deal: LiveDeal;
  now: number;
  onHide: () => void;
  onChecked: (flip: FlipCheck) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const label = sourceLabel(deal);
  const { flip } = deal;

  async function check() {
    setChecking(true);
    setCheckError(null);
    try {
      const res = await fetch("/api/live/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: deal.title, price: deal.price }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `Request failed: ${res.status}`);
      onChecked(json as FlipCheck);
    } catch (err) {
      setCheckError((err as Error).message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <article className={styles.message}>
      <div className={styles.avatar} aria-hidden>
        {label.replace(/^Slickdeals:? /, "").charAt(0)}
      </div>
      <div className={styles.body}>
        <div className={styles.meta}>
          <strong>{label}</strong>
          <time dateTime={deal.pubDate ?? deal.firstSeenAt}>
            {deal.pubDate ? `posted ${ago(deal.pubDate, now)}` : `found ${ago(deal.firstSeenAt, now)}`}
          </time>
        </div>
        <div className={`${styles.embed} ${flip?.isFlip ? styles.flipEmbed : deal.isLikelyPriceError ? styles.errorEmbed : ""}`}>
          <div className={styles.embedText}>
            <a className={styles.dealTitle} href={safeLink(deal.link)} target="_blank" rel="noopener noreferrer">
              {deal.title}
            </a>
            {deal.description && <p className={styles.description}>{deal.description}</p>}
            <dl className={styles.facts}>
              <div>
                <dt>Price</dt>
                <dd>{deal.price == null ? "See post" : deal.price === 0 ? "Free" : dollars(deal.price)}</dd>
              </div>
              {deal.originalPrice != null && (
                <div>
                  <dt>Usual price</dt>
                  <dd>{dollars(deal.originalPrice)}</dd>
                </div>
              )}
              {deal.discountPercent != null && (
                <div>
                  <dt>Discount</dt>
                  <dd>{Math.round(deal.discountPercent)}% off</dd>
                </div>
              )}
              {flip?.status === "estimated" && (
                <>
                  <div>
                    <dt>eBay asking</dt>
                    <dd>{dollars(flip.expectedSaleDollars!)}</dd>
                  </div>
                  <div>
                    <dt>Est. profit</dt>
                    <dd className={flip.estimatedProfitDollars! > 0 ? styles.gain : styles.loss}>
                      {dollars(flip.estimatedProfitDollars!)}
                    </dd>
                  </div>
                </>
              )}
            </dl>
            {deal.isLikelyPriceError && (
              <p className={styles.note}>
                {isReportedPriceError(deal)
                  ? "Posted as a price error. The store may cancel the order."
                  : "A discount this big can be a price error, or an inflated list price."}
              </p>
            )}
            {flip?.status === "estimated" && (
              <p className={styles.note}>
                From {flip.listingCount} eBay listings&apos; asking prices, after fees and about $10 shipping, before sales tax.
                {flip.needsMatchCheck && " The gap is unusually big, so make sure it's the same item."}
              </p>
            )}
            {flip?.status === "no-match" && <p className={styles.note}>Too few matching eBay listings to estimate a profit.</p>}
            {checkError && <p className={styles.note}>eBay check failed: {checkError}</p>}
          </div>
          {deal.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- external, unpredictable hosts
            <img
              className={styles.thumb}
              src={deal.imageUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          )}
        </div>
        <div className={styles.actions}>
          <a className={styles.primary} href={safeLink(deal.link)} target="_blank" rel="noopener noreferrer">
            Open deal
          </a>
          {flip ? (
            <a className={styles.button} href={flip.soldSearchUrl} target="_blank" rel="noopener noreferrer">
              eBay sold prices
            </a>
          ) : (
            !!deal.price && (
              <button className={styles.button} onClick={check} disabled={checking}>
                {checking ? "Checking eBay…" : "Check eBay profit"}
              </button>
            )
          )}
          <button className={styles.button} onClick={onHide}>
            Hide
          </button>
        </div>
      </div>
    </article>
  );
}
