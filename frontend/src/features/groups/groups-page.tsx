import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, SearchX, UserPlus, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AvatarGroup } from '@/components/ui/avatar';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { useGroups } from '@/hooks/use-groups';
import { useSites } from '@/hooks/use-sites';
import { useUsers } from '@/hooks/use-users';
import { PersonAvatar } from '@/features/todos/person-avatar';
import { ListToolbar } from '@/features/directory/list-toolbar';
import { matchesSearch } from '@/features/directory/text';
import type { Group, User } from '@/api/types';
import { GroupActions } from './components/group-actions';
import { GroupFormDialog } from './components/group-form-dialog';
import { GroupMembersSheet } from './components/group-members-sheet';
import { LoadError } from '@/components/load-error';

const FACES = 4;

/** Groups of every site the caller manages, with the people in them. */
export function GroupsList() {
    const { t } = useTranslation();
    const { data: groups = [], isLoading, isLoadingError, refetch } = useGroups(true, true);
    const { data: sites = [] } = useSites();
    const { data: users } = useUsers();
    const showSites = sites.length > 1;

    const [search, setSearch] = useState('');
    const [site, setSite] = useState('all');
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [groupToEdit, setGroupToEdit] = useState<Group | undefined>(undefined);
    const [groupToManage, setGroupToManage] = useState<Group | undefined>(undefined);

    const membersByGroup = useMemo(() => {
        const map = new Map<number, User[]>();
        for (const user of users ?? []) {
            for (const id of user.groupIds ?? []) map.set(id, [...(map.get(id) ?? []), user]);
        }
        return map;
    }, [users]);

    const shown = groups.filter(
        (group) => (site === 'all' || String(group.siteId) === site) && matchesSearch(search, group.name, group.description),
    );

    const openForm = (group?: Group) => {
        setGroupToEdit(group);
        setIsFormOpen(true);
    };

    return (
        <div className="space-y-4">
            <ListToolbar
                search={search}
                onSearchChange={setSearch}
                searchLabel={t('groupMgmt.page.search')}
                sites={sites}
                site={site}
                onSiteChange={setSite}
            >
                <Button onClick={() => openForm()}>
                    <Plus className="h-4 w-4" />
                    {t('groups.addGroup')}
                </Button>
            </ListToolbar>

            <Card className="gap-0 overflow-hidden py-0 shadow-sm">
                {isLoading ? (
                    <div className="space-y-4 p-4">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <div key={i} className="flex items-center gap-3">
                                <Skeleton className="h-9 w-9 rounded-lg" />
                                <Skeleton className="h-4 w-40" />
                                <Skeleton className="ml-auto h-7 w-24" />
                            </div>
                        ))}
                    </div>
                ) : isLoadingError ? (
                    <LoadError className="m-4" onRetry={refetch} />
                ) : shown.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                        {groups.length === 0 ? (
                            <>
                                <UsersRound className="mb-3 h-10 w-10 text-muted-foreground/40" />
                                <h3 className="font-semibold">{t('groupMgmt.page.emptyTitle')}</h3>
                                <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('groupMgmt.page.emptyBody')}</p>
                            </>
                        ) : (
                            <>
                                <SearchX className="mb-3 h-10 w-10 text-muted-foreground/40" />
                                <h3 className="font-semibold">{t('groupMgmt.page.noMatch')}</h3>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="mt-4"
                                    onClick={() => {
                                        setSearch('');
                                        setSite('all');
                                    }}
                                >
                                    {t('directory.clearFilters')}
                                </Button>
                            </>
                        )}
                    </div>
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-transparent">
                                <TableHead className="pl-5">{t('groupMgmt.page.columns.group')}</TableHead>
                                {showSites && <TableHead className="hidden md:table-cell">{t('groupMgmt.page.columns.site')}</TableHead>}
                                <TableHead>{t('groupMgmt.page.columns.members')}</TableHead>
                                <TableHead className="w-14"><span className="sr-only">{t('common.actions')}</span></TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {shown.map((group) => (
                                <TableRow key={group.id}>
                                    <TableCell className="py-2.5 pl-5">
                                        <div className="flex items-center gap-3">
                                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                                <UsersRound className="h-4 w-4" />
                                            </span>
                                            <div className="min-w-0 max-w-80">
                                                <button
                                                    type="button"
                                                    onClick={() => openForm(group)}
                                                    className="block max-w-full truncate rounded-sm text-left font-medium outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                                                >
                                                    {group.name}
                                                </button>
                                                {group.description && (
                                                    <p className="truncate text-xs text-muted-foreground" title={group.description}>{group.description}</p>
                                                )}
                                            </div>
                                        </div>
                                    </TableCell>
                                    {showSites && (
                                        <TableCell className="hidden md:table-cell">
                                            {group.site && <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">{group.site.name}</span>}
                                        </TableCell>
                                    )}
                                    <TableCell>
                                        <MembersButton
                                            group={group}
                                            members={membersByGroup.get(group.id) ?? []}
                                            onClick={() => setGroupToManage(group)}
                                        />
                                    </TableCell>
                                    <TableCell className="pr-3 text-right">
                                        <GroupActions group={group} onEdit={openForm} onManageMembers={setGroupToManage} />
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </Card>

            <GroupFormDialog
                open={isFormOpen}
                onOpenChange={setIsFormOpen}
                groupToEdit={groupToEdit}
                onManageMembers={(group) => {
                    setIsFormOpen(false);
                    setGroupToManage(group);
                }}
            />
            <GroupMembersSheet
                group={groupToManage}
                open={!!groupToManage}
                onOpenChange={(open) => !open && setGroupToManage(undefined)}
            />
        </div>
    );
}

/** The first faces of the group and its size; opens the members panel. */
function MembersButton({ group, members, onClick }: { group: Group; members: User[]; onClick: () => void }) {
    const { t } = useTranslation();
    const count = group.memberCount ?? 0;
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={t('groupMgmt.page.membersOf', { name: group.name, n: count })}
            className="-ml-2 flex items-center gap-2 whitespace-nowrap rounded-full py-1 pl-2 pr-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
            {count === 0 ? (
                <>
                    <UserPlus className="h-4 w-4" />
                    {t('groupMgmt.page.addMembers')}
                </>
            ) : (
                <>
                    <AvatarGroup className="-space-x-1">
                        {members.slice(0, FACES).map((member) => (
                            <PersonAvatar key={member.id} person={member} className="size-7 bg-card [&_[data-slot=avatar-fallback]]:text-[10px]" />
                        ))}
                    </AvatarGroup>
                    <span className="tabular-nums">{count}</span>
                </>
            )}
        </button>
    );
}
