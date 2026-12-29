import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  Check,
  ExternalLink,
  Info,
  Pencil,
  Settings2,
} from 'lucide-react';
import { useAppState } from '../../context/AppStateContext';
import { formatGroupHierarchyName, sortGroupsHierarchically } from '../../utils/groupRules';
import {
  buildGoogleCalendarEmbedUrl,
  buildGoogleCalendarSubscribeUrl,
  normalizeGoogleCalendarId,
  type GoogleCalendarViewMode,
} from '../../utils/googleCalendar';
import { canEditGroup } from '../../utils/securityGuards';

interface GroupCalendarViewProps {
  onOpenGroupDetail: (groupId: string) => void;
  onOpenGroupEditor?: (groupId: string) => void;
}

export const GroupCalendarView: React.FC<GroupCalendarViewProps> = ({
  onOpenGroupDetail,
  onOpenGroupEditor,
}) => {
  const { currentBundle, actor } = useAppState();
  const [calendarMode, setCalendarMode] = useState<GoogleCalendarViewMode>('MONTH');
  const [hiddenGroupIds, setHiddenGroupIds] = useState<string[]>([]);
  const [showManageMenu, setShowManageMenu] = useState(false);

  const orderedGroups = useMemo(
    () => (currentBundle ? sortGroupsHierarchically(currentBundle.groups) : []),
    [currentBundle]
  );

  // 公開GoogleカレンダーIDが設定されているグループ一覧
  const groupsWithCalendar = useMemo(
    () =>
      orderedGroups
        .map((g) => {
          const parsed = normalizeGoogleCalendarId(g.googleCalendarId ?? '');
          return {
            group: g,
            calendarId: parsed.valid ? parsed.calendarId : '',
          };
        })
        .filter((item) => item.calendarId.length > 0),
    [orderedGroups]
  );

  const editableGroups = useMemo(
    () =>
      currentBundle
        ? orderedGroups.filter((g) => canEditGroup(actor, g, currentBundle))
        : [],
    [actor, currentBundle, orderedGroups]
  );

  // グループ一覧が変わったら存在しないIDを除外
  useEffect(() => {
    const validIds = new Set(groupsWithCalendar.map((item) => item.group.id));
    setHiddenGroupIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [groupsWithCalendar]);

  const activeCalendarEntries = useMemo(
    () =>
      groupsWithCalendar
        .filter((item) => !hiddenGroupIds.includes(item.group.id))
        .map((item) => ({
          group: item.group,
          calendarId: item.calendarId,
          color: item.group.color,
        })),
    [groupsWithCalendar, hiddenGroupIds]
  );

  const embedUrl = useMemo(
    () =>
      buildGoogleCalendarEmbedUrl(
        activeCalendarEntries.map((e) => ({
          calendarId: e.calendarId,
          color: e.color,
        })),
        { mode: calendarMode }
      ),
    [activeCalendarEntries, calendarMode]
  );

  if (!currentBundle) return null;

  const toggleGroupCalendar = (groupId: string) => {
    setHiddenGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    );
  };

  return (
    <div
      className="flex-1 flex flex-col h-full bg-slate-50 overflow-hidden"
      data-testid="group-calendar-view"
    >
      {/* 上部コントロールバー：表示グループ選択・月/週/リスト切替・グループ設定ショートカット（スマホ横スクロール対応） */}
      <div className="bg-white border-b border-slate-200 px-2.5 sm:px-3.5 py-2 space-y-1.5 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2 shrink-0">
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 min-w-0 overflow-x-auto pb-0.5 sm:pb-0">
          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-slate-700 mr-1 whitespace-nowrap shrink-0">
            <Calendar size={14} className="text-indigo-600" />
            表示中（{activeCalendarEntries.length}/{groupsWithCalendar.length}）
          </span>

          {groupsWithCalendar.map(({ group }) => {
            const isChecked = !hiddenGroupIds.includes(group.id);
            const label = formatGroupHierarchyName(group, currentBundle.groups, {
              preferShortName: true,
            });
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => toggleGroupCalendar(group.id)}
                title={`${formatGroupHierarchyName(group, currentBundle.groups)} のカレンダーを表示切替`}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold border transition whitespace-nowrap shrink-0 ${
                  isChecked
                    ? 'text-white border-transparent shadow-2xs'
                    : 'bg-slate-50 text-slate-500 border-slate-300 hover:bg-slate-100'
                }`}
                style={isChecked ? { backgroundColor: group.color } : undefined}
                data-testid={`calendar-group-toggle-${group.id}`}
              >
                {isChecked ? (
                  <Check size={12} />
                ) : (
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: group.color }}
                  />
                )}
                <span className="max-w-[160px] truncate">{label}</span>
              </button>
            );
          })}

          {hiddenGroupIds.length > 0 && (
            <button
              type="button"
              onClick={() => setHiddenGroupIds([])}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap shrink-0"
            >
              すべて表示
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap sm:flex-wrap overflow-x-auto pb-0.5 sm:pb-0">
          {/* 月 / 週 / 予定リスト 切替 */}
          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 shrink-0">
            {(
              [
                { id: 'MONTH', label: '月' },
                { id: 'WEEK', label: '週' },
                { id: 'AGENDA', label: '予定リスト' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCalendarMode(opt.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                  calendarMode === opt.id
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {embedUrl && (
            <a
              href={embedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              title="別タブでGoogleカレンダーを大きく開く"
            >
              <ExternalLink size={13} /> 別タブで開く
            </a>
          )}

          {onOpenGroupEditor && editableGroups.length > 0 && (
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowManageMenu((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700 whitespace-nowrap"
                data-testid="calendar-manage-groups-btn"
              >
                <Settings2 size={13} /> カレンダー設定
              </button>

              {showManageMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40 sm:hidden bg-slate-900/20"
                    onClick={() => setShowManageMenu(false)}
                  />
                  <div className="fixed inset-x-3 top-36 sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-1.5 z-50 sm:w-72 max-h-[65dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl p-3 space-y-2">
                  <div className="text-[11px] font-extrabold text-slate-700">
                    各グループの公開Googleカレンダー設定
                  </div>
                  <p className="text-[10px] text-slate-500 leading-relaxed">
                    グループを選んで「公開Googleカレンダーアドレス」を設定すると、全員がこの画面で予定を確認できます。
                  </p>
                  <div className="space-y-1">
                    {editableGroups.map((g) => {
                      const hasCal = Boolean(
                        normalizeGoogleCalendarId(g.googleCalendarId ?? '').calendarId
                      );
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => {
                            setShowManageMenu(false);
                            onOpenGroupEditor(g.id);
                          }}
                          className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 px-2.5 py-1.5 text-left transition"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: g.color }}
                            />
                            <span className="text-xs font-bold text-slate-800 truncate">
                              {formatGroupHierarchyName(g, currentBundle.groups, {
                                preferShortName: true,
                              })}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                              hasCal
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-white border border-slate-200 text-slate-500'
                            }`}
                          >
                            <Pencil size={10} />
                            {hasCal ? '設定済' : '未設定'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* メイン：Googleカレンダー埋め込みビュー or 未設定ガイド（スマホ縦画面でも縦横スクロールで見切れ防止） */}
      <div className="flex-1 flex flex-col min-h-0 p-2 sm:p-3 gap-2 overflow-y-auto">
        {embedUrl ? (
          <>
            {calendarMode !== 'AGENDA' && (
              <div className="sm:hidden flex items-center justify-between rounded-lg bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-[11px] font-bold text-indigo-800 shrink-0">
                <span>横スクロールで見られます（スマホは「予定リスト」もおすすめ）</span>
                <button
                  type="button"
                  onClick={() => setCalendarMode('AGENDA')}
                  className="ml-2 rounded bg-indigo-600 px-2 py-0.5 text-[10px] text-white shrink-0"
                >
                  予定リスト
                </button>
              </div>
            )}
            <div className="flex-1 min-h-[460px] rounded-2xl border border-slate-200 bg-white shadow-xs overflow-x-auto overflow-y-hidden relative">
              <div
                className={`h-full min-h-[460px] ${
                  calendarMode === 'AGENDA' ? 'w-full' : 'min-w-[640px] sm:min-w-0 w-full'
                }`}
              >
                <iframe
                  key={embedUrl}
                  src={embedUrl}
                  title="グループ公開Googleカレンダー"
                  className="w-full h-full border-0"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
            </div>

            {/* 下部：グループ別のGoogleカレンダー追加ショートカット＆補足 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[11px] text-slate-600">
              <div className="flex items-center gap-1.5">
                <Info size={13} className="text-indigo-500 shrink-0" />
                <span>
                  Googleカレンダー側で「一般公開」に設定されたグループ予定を統合表示しています。
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeCalendarEntries.map(({ group, calendarId }) => {
                  const subUrl = buildGoogleCalendarSubscribeUrl(calendarId);
                  if (!subUrl) return null;
                  return (
                    <span
                      key={group.id}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-50 border border-slate-200 px-2 py-0.5"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenGroupDetail(group.id)}
                        className="inline-flex items-center gap-1 font-bold text-slate-700 hover:text-indigo-700"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: group.color }}
                        />
                        {group.shortName?.trim() || group.name}
                      </button>
                      <a
                        href={subUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-indigo-600 hover:underline font-bold ml-1"
                        title="自分のGoogleカレンダーに登録する"
                      >
                        <CalendarPlus size={11} /> 登録
                      </a>
                    </span>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-lg w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-xs text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
                <Calendar size={24} />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-extrabold text-slate-900">
                  {groupsWithCalendar.length === 0
                    ? 'まだ公開Googleカレンダーが設定されているグループがありません'
                    : '表示するグループカレンダーがすべてOFFになっています'}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {groupsWithCalendar.length === 0
                    ? '管理者またはグループオーナーが、グループ編集画面で「公開Googleカレンダーアドレス（xxxx@group.calendar.google.com）」を設定すると、参加者全員がこの画面からグループ予定を見られるようになります。'
                    : '上のグループボタンをクリックして表示をONにしてください。'}
                </p>
              </div>

              {groupsWithCalendar.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setHiddenGroupIds([])}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                >
                  すべてのグループカレンダーを表示する
                </button>
              ) : (
                onOpenGroupEditor &&
                editableGroups.length > 0 && (
                  <div className="pt-2 space-y-2 text-left">
                    <div className="text-[11px] font-bold text-slate-500 text-center">
                      カレンダーを設定するグループを選択
                    </div>
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {editableGroups.slice(0, 8).map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => onOpenGroupEditor(g.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 px-3 py-1.5 text-xs font-bold text-slate-800 transition"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: g.color }}
                          />
                          {formatGroupHierarchyName(g, currentBundle.groups, {
                            preferShortName: true,
                          })}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
