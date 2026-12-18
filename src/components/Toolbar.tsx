import type { RefObject } from 'react';
import { addYears } from 'date-fns';
import { shiftCursor, viewTitle } from '../lib/dates';
import type { Profile, ViewMode } from '../lib/types';
import { Avatar, Icon, Segmented } from './ui';

interface Props {
  view: ViewMode;
  setView: (v: ViewMode) => void;
  cursor: Date;
  setCursor: (d: Date | ((d: Date) => Date)) => void;
  onMenu: () => void;
  query: string;
  setQuery: (q: string) => void;
  searchRef: RefObject<HTMLInputElement>;
  unread: number;
  onBell: () => void;
  online: boolean;
  onCreate: () => void;
  me: Profile;
  onProfile: () => void;
}

export function Toolbar(p: Props) {
  const showYearJump = p.view === 'month' || p.view === 'list';
  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <button className="icon-btn menu-btn" onClick={p.onMenu} aria-label="Меню">
          <Icon name="menu" />
        </button>
        <button className="btn btn-ghost today-btn" onClick={() => p.setCursor(new Date())}>
          Сегодня
        </button>
        <div className="nav-arrows">
          {showYearJump && (
            <button className="icon-btn hide-sm" title="Год назад" onClick={() => p.setCursor((c) => addYears(c, -1))}>
              <span className="dbl">«</span>
            </button>
          )}
          <button className="icon-btn" onClick={() => p.setCursor((c) => shiftCursor(p.view, c, -1))} aria-label="Назад">
            <Icon name="chevronLeft" />
          </button>
          <button className="icon-btn" onClick={() => p.setCursor((c) => shiftCursor(p.view, c, 1))} aria-label="Вперёд">
            <Icon name="chevronRight" />
          </button>
          {showYearJump && (
            <button className="icon-btn hide-sm" title="Год вперёд" onClick={() => p.setCursor((c) => addYears(c, 1))}>
              <span className="dbl">»</span>
            </button>
          )}
        </div>
        <h2 className="view-title">{viewTitle(p.view, p.cursor)}</h2>
        {!p.online && (
          <span className="offline" title="Нет соединения с сервером синхронизации, переподключаемся">
            <Icon name="wifiOff" size={16} />
          </span>
        )}
      </div>

      <div className="toolbar-right">
        <label className="search">
          <Icon name="search" size={16} />
          <input
            ref={p.searchRef}
            value={p.query}
            onChange={(e) => p.setQuery(e.target.value)}
            placeholder="Поиск событий и людей"
            onKeyDown={(e) => e.key === 'Escape' && p.setQuery('')}
          />
          {p.query && (
            <button className="icon-btn small" onClick={() => p.setQuery('')} aria-label="Очистить">
              <Icon name="x" size={14} />
            </button>
          )}
        </label>
        <Segmented
          value={p.view}
          onChange={p.setView}
          options={[
            { value: 'month', label: 'Месяц', title: 'M' },
            { value: 'week', label: 'Неделя', title: 'W' },
            { value: 'day', label: 'День', title: 'D' },
            { value: 'list', label: 'Список', title: 'L' },
          ]}
        />
        <button className="icon-btn bell" onClick={p.onBell} aria-label="Уведомления">
          <Icon name="bell" />
          {p.unread > 0 && <span className="badge">{p.unread > 99 ? '99+' : p.unread}</span>}
        </button>
        <button className="avatar-btn" onClick={p.onProfile} aria-label="Профиль и настройки">
          <Avatar name={p.me.display_name} color={p.me.color} size={30} />
        </button>
      </div>
    </header>
  );
}
