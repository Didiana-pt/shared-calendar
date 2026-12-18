import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, addMinutes, isSameDay, startOfDay, startOfWeek } from 'date-fns';
import { capitalize, fmt, timeLabel, touchesDay, WEEK } from '../lib/dates';
import type { Occurrence } from '../lib/types';
import { eventStyle } from '../components/eventStyle';
import { Avatar, Icon } from '../components/ui';
import { eventPeople } from '../lib/permissions';
import type { ViewProps } from './MonthView';

const HOUR = 48; // px per hour
const SNAP = 15; // minutes
const MIN_VISUAL = 22; // minutes of minimum height used for layout

type Drag = {
  kind: 'move' | 'resize' | 'create';
  occ?: Occurrence;
  startX: number;
  startY: number;
  startDay: number;
  startMin: number;
  curStart: Date;
  curEnd: Date;
  moved: boolean;
  rect: DOMRect | null;
};

const snap = (m: number) => Math.round(m / SNAP) * SNAP;

export function TimeGrid({ occurrences, people, me, cursor, canEdit, onSelect, onCreate, onMove, onOpenDay, days: n }: ViewProps & { days: number }) {
  const first = n === 7 ? startOfWeek(cursor, WEEK) : startOfDay(cursor);
  const days = useMemo(() => Array.from({ length: n }, (_, i) => addDays(first, i)), [first.getTime(), n]); // eslint-disable-line
  const scrollRef = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // initial scroll: a bit before now, or 08:00
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const inRange = days.some((d) => isSameDay(d, new Date()));
    const h = inRange ? Math.max(0, new Date().getHours() - 2) : 8;
    el.scrollTop = h * HOUR;
  }, [n]); // eslint-disable-line

  const allDay = occurrences.filter((o) => o.event.all_day);
  const timed = occurrences.filter((o) => !o.event.all_day);

  // ---- pointer math --------------------------------------------------------
  const pos = (clientX: number, clientY: number) => {
    const r = colsRef.current!.getBoundingClientRect();
    const day = Math.min(n - 1, Math.max(0, Math.floor(((clientX - r.left) / r.width) * n)));
    const min = Math.min(24 * 60, Math.max(0, ((clientY - r.top) / HOUR) * 60));
    return { day, min };
  };

  useEffect(() => {
    if (!drag) return;
    const onMoveEv = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.abs(e.clientX - d.startX) > 4 || Math.abs(e.clientY - d.startY) > 4;
      const p = pos(e.clientX, e.clientY);
      let curStart = d.curStart;
      let curEnd = d.curEnd;
      if (d.kind === 'move' && d.occ) {
        const deltaMin = snap(p.min - d.startMin);
        const dayDelta = p.day - d.startDay;
        curStart = addMinutes(addDays(d.occ.start, dayDelta), deltaMin);
        curEnd = addMinutes(addDays(d.occ.end, dayDelta), deltaMin);
      } else if (d.kind === 'resize' && d.occ) {
        const deltaMin = snap(p.min - d.startMin);
        const end = addMinutes(d.occ.end, deltaMin);
        curEnd = end.getTime() < d.occ.start.getTime() + SNAP * 60000 ? addMinutes(d.occ.start, SNAP) : end;
      } else if (d.kind === 'create') {
        const dayStart = days[d.startDay];
        const a = snap(d.startMin - SNAP / 2);
        const b = snap(p.min);
        const lo = Math.min(a, b);
        const hi = Math.max(a + SNAP, b);
        curStart = addMinutes(dayStart, lo);
        curEnd = addMinutes(dayStart, hi);
      }
      setDrag({ ...d, moved, curStart, curEnd });
    };
    const onUp = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (d.kind === 'create') {
        if (d.moved) onCreate(d.curStart, d.curEnd);
        else {
          const s = addMinutes(days[d.startDay], Math.floor(d.startMin / 30) * 30);
          onCreate(s, addMinutes(s, 60));
        }
      } else if (d.occ) {
        if (!d.moved) onSelect(d.occ, d.rect);
        else onMove(d.occ, d.curStart, d.curEnd);
      }
    };
    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag !== null]); // eslint-disable-line

  const startDrag = (e: React.PointerEvent, kind: Drag['kind'], occ?: Occurrence) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // touch: no drag (keeps scrolling smooth); taps still work
    if (e.pointerType === 'touch') {
      if (kind === 'create') {
        const p = pos(e.clientX, e.clientY);
        const s = addMinutes(days[p.day], Math.floor(p.min / 30) * 30);
        onCreate(s, addMinutes(s, 60));
      } else if (occ) onSelect(occ, null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const p = pos(e.clientX, e.clientY);
    const editable = occ ? canEdit(occ.event) : true;
    setDrag({
      kind: editable ? kind : 'move',
      occ,
      startX: e.clientX,
      startY: e.clientY,
      startDay: p.day,
      startMin: p.min,
      curStart: occ?.start ?? addMinutes(days[p.day], snap(p.min)),
      curEnd: occ?.end ?? addMinutes(days[p.day], snap(p.min) + SNAP),
      moved: false,
      rect: (e.currentTarget as HTMLElement).getBoundingClientRect(),
    });
    if (!editable) {
      // read-only: behave like a click
      setDrag(null);
      if (occ) onSelect(occ, (e.currentTarget as HTMLElement).getBoundingClientRect());
    }
  };

  const shown = drag?.occ && drag.moved
    ? timed.map((o) => (o.key === drag.occ!.key ? { ...o, start: drag.curStart, end: drag.curEnd } : o))
    : timed;

  return (
    <div className={`timegrid days-${n}`}>
      <div className="tg-head">
        <div className="tg-gutter" />
        {days.map((d) => (
          <button key={d.toISOString()} className={`tg-dayhead ${isSameDay(d, now) ? 'today' : ''}`} onClick={() => onOpenDay(d)}>
            <span className="tg-dow">{capitalize(fmt(d, n === 1 ? 'EEEE' : 'EEEEEE'))}</span>
            <span className="tg-date">{d.getDate()}</span>
          </button>
        ))}
      </div>

      <div className="tg-allday">
        <div className="tg-gutter tg-allday-label">весь день</div>
        {days.map((d) => (
          <div
            key={d.toISOString()}
            className="tg-allday-cell"
            onClick={(e) => e.target === e.currentTarget && onCreate(startOfDay(d), addDays(startOfDay(d), 1), true)}
          >
            {allDay.filter((o) => touchesDay(o.start, o.end, d)).map((o) => (
              <button
                key={o.key}
                className={`chip chip-${o.event.type}`}
                style={eventStyle(o.event, people)}
                onClick={(e) => onSelect(o, e.currentTarget.getBoundingClientRect())}
              >
                <span className="chip-title">{o.event.title}</span>
                {o.event.type === 'shared' && <Icon name="users" size={12} className="chip-icon" />}
              </button>
            ))}
          </div>
        ))}
      </div>

      <div className="tg-scroll" ref={scrollRef}>
        <div className="tg-body" style={{ height: 24 * HOUR }}>
          <div className="tg-gutter tg-hours">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="tg-hour" style={{ top: h * HOUR }}>
                {h > 0 && `${String(h).padStart(2, '0')}:00`}
              </div>
            ))}
          </div>
          <div className="tg-cols" ref={colsRef}>
            {days.map((d, i) => (
              <DayColumn
                key={d.toISOString()}
                day={d}
                index={i}
                n={n}
                occurrences={shown.filter((o) => touchesDay(o.start, o.end, d))}
                people={people}
                me={me}
                now={now}
                draggingKey={drag?.moved ? drag.occ?.key : undefined}
                createGhost={drag?.kind === 'create' && isSameDay(drag.curStart, d) ? drag : null}
                onPointerDownEmpty={(e) => startDrag(e, 'create')}
                onPointerDownEvent={(e, o, kind) => startDrag(e, kind, o)}
                canEdit={canEdit}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function layout(items: Occurrence[], day: Date) {
  const dayStart = startOfDay(day).getTime();
  const dayEnd = addDays(startOfDay(day), 1).getTime();
  const segs = items
    .map((o) => {
      const s = Math.max(o.start.getTime(), dayStart);
      const e = Math.min(Math.max(o.end.getTime(), s + MIN_VISUAL * 60000), dayEnd);
      return { o, s, e };
    })
    .sort((a, b) => a.s - b.s || b.e - a.e);

  const out: { o: Occurrence; s: number; e: number; col: number; cols: number }[] = [];
  let cluster: typeof out = [];
  let columns: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const c of cluster) c.cols = columns.length;
    cluster = [];
    columns = [];
  };
  for (const seg of segs) {
    if (seg.s >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    let col = columns.findIndex((end) => end <= seg.s);
    if (col < 0) {
      col = columns.length;
      columns.push(seg.e);
    } else columns[col] = seg.e;
    const item = { ...seg, col, cols: 1 };
    out.push(item);
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, seg.e);
  }
  flush();
  return { items: out, dayStart };
}

function DayColumn({
  day, occurrences, people, now, draggingKey, createGhost, onPointerDownEmpty, onPointerDownEvent, canEdit,
}: {
  day: Date;
  index: number;
  n: number;
  occurrences: Occurrence[];
  people: ViewProps['people'];
  me: string;
  now: Date;
  draggingKey?: string;
  createGhost: Drag | null;
  onPointerDownEmpty: (e: React.PointerEvent) => void;
  onPointerDownEvent: (e: React.PointerEvent, o: Occurrence, kind: 'move' | 'resize') => void;
  canEdit: ViewProps['canEdit'];
}) {
  const { items, dayStart } = useMemo(() => layout(occurrences, day), [occurrences, day]);
  const isToday = isSameDay(day, now);
  const y = (t: number) => ((t - dayStart) / 3_600_000) * HOUR;

  return (
    <div className={`tg-col ${isToday ? 'today' : ''}`} onPointerDown={(e) => e.target === e.currentTarget && onPointerDownEmpty(e)}>
      {Array.from({ length: 24 }, (_, h) => (
        <div key={h} className="tg-line" style={{ top: h * HOUR }} />
      ))}
      {items.map(({ o, s, e, col, cols }) => {
        const top = y(s);
        const height = Math.max(18, y(e) - top - 1);
        const compact = height < 38;
        const ev = o.event;
        const ppl = eventPeople(ev);
        return (
          <div
            key={o.key}
            className={`tg-event chip-${ev.type} ${draggingKey === o.key ? 'dragging' : ''} ${compact ? 'compact' : ''}`}
            style={{
              ...eventStyle(ev, people, { past: o.end < now }),
              top,
              height,
              left: `calc(${(col / cols) * 100}% + 2px)`,
              width: `calc(${(1 / cols) * 100}% - 4px)`,
            }}
            onPointerDown={(e2) => onPointerDownEvent(e2, o, 'move')}
            role="button"
            tabIndex={0}
            onKeyDown={(k) => k.key === 'Enter' && onPointerDownEvent({ button: 0, pointerType: 'touch', stopPropagation() {}, preventDefault() {} } as any, o, 'move')}
            title={`${ev.title} · ${timeLabel(o.start)}–${timeLabel(o.end)}`}
          >
            <div className="tg-event-title">
              {ev.title}
              {ev.type === 'shared' && <Icon name="users" size={12} className="chip-icon" />}
              {ev.recurrence_freq && <Icon name="repeat" size={11} className="chip-icon" />}
            </div>
            {!compact && (
              <div className="tg-event-time">
                {timeLabel(o.start)}–{timeLabel(o.end)}
                {ev.location ? ` · ${ev.location}` : ''}
              </div>
            )}
            {!compact && height > 64 && ev.type === 'shared' && (
              <div className="tg-event-people">
                {ppl.slice(0, 5).map((id) => {
                  const p = people.get(id);
                  return p ? <Avatar key={id} name={p.profile.display_name} color={p.color} size={16} /> : null;
                })}
              </div>
            )}
            {canEdit(ev) && (
              <div className="tg-resize" onPointerDown={(e2) => onPointerDownEvent(e2, o, 'resize')} />
            )}
          </div>
        );
      })}
      {createGhost && (
        <div className="tg-ghost" style={{ top: y(createGhost.curStart.getTime()), height: Math.max(12, y(createGhost.curEnd.getTime()) - y(createGhost.curStart.getTime())) }}>
          {timeLabel(createGhost.curStart)}–{timeLabel(createGhost.curEnd)}
        </div>
      )}
      {isToday && <div className="now-line" style={{ top: y(now.getTime()) }} />}
    </div>
  );
}
