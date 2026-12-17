import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { CreateBoardDto, KanbanScope, KanbanTeam } from '@/api/kanban';
import type { UserSite } from '@/api/types';
import { useKanbanTeams } from '@/hooks/use-kanban';

interface Props {
    open: boolean;
    /** Managers may make a board for a whole site. */
    isManager: boolean;
    sites: UserSite[];
    saving: boolean;
    onCreate: (dto: CreateBoardDto) => void;
    onClose: () => void;
}

export function NewBoardDialog({ open, ...props }: Props) {
    return (
        <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
            <DialogContent className="sm:max-w-md">{open && <NewBoardForm {...props} />}</DialogContent>
        </Dialog>
    );
}

function NewBoardForm({ isManager, sites, saving, onCreate, onClose }: Omit<Props, 'open'>) {
    const { t } = useTranslation();
    const { data: teams = [] } = useKanbanTeams();
    const [name, setName] = useState('');
    const [scope, setScope] = useState<KanbanScope>('PRIVATE');
    const [pickedTeam, setPickedTeam] = useState('');
    const [pickedSite, setPickedSite] = useState('');

    const canTeam = teams.length > 0;
    const team: KanbanTeam | undefined = teams.find((candidate) => String(candidate.id) === pickedTeam) ?? teams[0];
    const site = sites.find((candidate) => String(candidate.siteId) === pickedSite) ?? sites.find((s) => s.isDefault) ?? sites[0];

    const canCreate = name.trim().length > 0 && !saving && (scope !== 'TEAM' || team !== undefined);
    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (!canCreate) return;
        onCreate({
            name: name.trim(),
            scope,
            groupId: scope === 'TEAM' ? team?.id : undefined,
            siteId: scope === 'TEAM' ? undefined : site?.siteId,
            // The names are data: they are written in the language of the person who makes the board.
            columns: [t('kanban.defaultColumns.todo'), t('kanban.defaultColumns.doing'), t('kanban.defaultColumns.done')],
        });
    };

    return (
        <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
                <DialogTitle>{t('kanban.newBoard.title')}</DialogTitle>
                <DialogDescription>{t('kanban.newBoard.description')}</DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
                <Label htmlFor="kanban-new-name">{t('kanban.board.nameField')}</Label>
                <Input id="kanban-new-name" value={name} maxLength={255} autoFocus onChange={(event) => setName(event.target.value)} />
            </div>

            <div className="space-y-2">
                <Label htmlFor="kanban-new-scope">{t('kanban.newBoard.shareWith')}</Label>
                <Select value={scope} onValueChange={(value) => setScope(value as KanbanScope)}>
                    <SelectTrigger id="kanban-new-scope" className="w-full">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="PRIVATE">{t('kanban.scope.PRIVATE')}</SelectItem>
                        {canTeam && <SelectItem value="TEAM">{t('kanban.scope.TEAM')}</SelectItem>}
                        {isManager && <SelectItem value="SITE">{t('kanban.scope.SITE')}</SelectItem>}
                    </SelectContent>
                </Select>
            </div>

            {scope === 'TEAM' && team && (
                <div className="space-y-2">
                    <Label htmlFor="kanban-new-team">{t('kanban.newBoard.team')}</Label>
                    <Select value={String(team.id)} onValueChange={setPickedTeam}>
                        <SelectTrigger id="kanban-new-team" className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {teams.map((candidate) => (
                                <SelectItem key={candidate.id} value={String(candidate.id)}>
                                    {candidate.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            )}

            {scope !== 'TEAM' && sites.length > 1 && site && (
                <div className="space-y-2">
                    <Label htmlFor="kanban-new-site">{t('kanban.newBoard.site')}</Label>
                    <Select value={String(site.siteId)} onValueChange={setPickedSite}>
                        <SelectTrigger id="kanban-new-site" className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {sites.map((candidate) => (
                                <SelectItem key={candidate.siteId} value={String(candidate.siteId)}>
                                    {candidate.siteName}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            )}

            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onClose}>
                    {t('common.cancel')}
                </Button>
                <Button type="submit" disabled={!canCreate}>
                    {saving ? t('common.saving') : t('kanban.newBoard.create')}
                </Button>
            </DialogFooter>
        </form>
    );
}
