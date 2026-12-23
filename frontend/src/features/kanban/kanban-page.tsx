import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Building2, Loader2, Lock, Plus, SquareKanban, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/api/http';
import { usePublicBranding } from '@/hooks/use-public-branding';
import { useBoards, useCreateBoard } from '@/hooks/use-kanban';
import { useAuthStore } from '@/stores';
import { cn } from '@/lib/utils';
import { BoardView } from './kanban-board';
import { KanbanTrashDialog } from './kanban-dialogs';
import { NewBoardDialog } from './new-board-dialog';
import { LoadError } from '@/components/load-error';

const SCOPE_ICON = { PRIVATE: Lock, TEAM: Users, SITE: Building2 } as const;

function BoardsPage() {
    const { t } = useTranslation();
    const [params, setParams] = useSearchParams();
    const { data: boards = [], isLoading, isLoadingError, refetch } = useBoards();
    const createBoard = useCreateBoard();
    const role = useAuthStore((state) => state.role);
    const sites = useAuthStore((state) => state.sites) ?? [];
    const isManager = role === 'MANAGER' || role === 'ADMIN' || role === 'SUPER_ADMIN';
    const [creating, setCreating] = useState(false);
    const [trashOpen, setTrashOpen] = useState(false);

    // The open board lives in the address, so a reload or a shared link comes back to it.
    const wanted = Number(params.get('board'));
    const current = boards.find((board) => board.id === wanted) ?? boards[0];
    const select = (id: number) => setParams({ board: String(id) }, { replace: true });

    return (
        <div className="mx-auto w-full max-w-[110rem] space-y-6 pb-12 pt-4 sm:pt-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <SquareKanban className="h-6 w-6" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight">{t('nav.kanban')}</h1>
                        <p className="text-sm text-muted-foreground">{t('kanban.subtitle')}</p>
                    </div>
                </div>
                <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setTrashOpen(true)}>
                        <Trash2 /> {t('kanban.trash.button')}
                    </Button>
                    <Button type="button" size="sm" onClick={() => setCreating(true)}>
                        <Plus /> {t('kanban.newBoard.button')}
                    </Button>
                </div>
            </div>

            {isLoading ? (
                <div className="flex h-64 items-center justify-center">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
            ) : isLoadingError ? (
                <LoadError onRetry={refetch} />
            ) : !current ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed bg-muted/20 px-6 py-16 text-center">
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                        <SquareKanban className="h-7 w-7 text-primary" />
                    </div>
                    <h2 className="text-base font-semibold">{t('kanban.emptyTitle')}</h2>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('kanban.emptyDescription')}</p>
                    <Button type="button" className="mt-5" onClick={() => setCreating(true)}>
                        <Plus /> {t('kanban.newBoard.button')}
                    </Button>
                </div>
            ) : (
                <>
                    {boards.length > 1 && (
                        <nav aria-label={t('kanban.boards')} className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                            {boards.map((board) => {
                                const Icon = SCOPE_ICON[board.scope];
                                const selected = board.id === current.id;
                                return (
                                    <button
                                        key={board.id}
                                        type="button"
                                        aria-current={selected ? 'page' : undefined}
                                        onClick={() => select(board.id)}
                                        className={cn(
                                            'flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                            selected ? 'border-primary bg-primary text-primary-foreground shadow-sm' : 'bg-card hover:bg-accent',
                                        )}
                                    >
                                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                                        {board.name}
                                        <span className={cn('text-xs tabular-nums', selected ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                                            {board._count.cards}
                                        </span>
                                    </button>
                                );
                            })}
                        </nav>
                    )}
                    <BoardView key={current.id} summary={current} onDeleted={() => setParams({}, { replace: true })} />
                </>
            )}

            <NewBoardDialog
                open={creating}
                isManager={isManager}
                sites={sites}
                saving={createBoard.isPending}
                onCreate={(dto) =>
                    createBoard.mutate(dto, {
                        onSuccess: (board) => {
                            setCreating(false);
                            select(board.id);
                        },
                        onError: (error) => toast.error(getErrorMessage(error, t('kanban.errors.create'))),
                    })
                }
                onClose={() => setCreating(false)}
            />
            <KanbanTrashDialog open={trashOpen} onOpenChange={setTrashOpen} />
        </div>
    );
}

export function KanbanPage() {
    // Public allowlist: /api/settings is SUPER_ADMIN-only, which would hide the page from every other role.
    const { getSettingAsBool, isLoading } = usePublicBranding();
    if (isLoading) {
        return (
            <div className="flex h-[400px] items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }
    if (!getSettingAsBool('addons.kanban.enabled')) return <Navigate to="/" replace />;
    return <BoardsPage />;
}
