import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, SearchX, Tv, Users as UsersIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Checkbox } from '@/components/ui/checkbox';
import { useUsers } from '@/hooks/use-users';
import { useSites } from '@/hooks/use-sites';
import { PersonAvatar } from '@/features/todos/person-avatar';
import { ListToolbar } from '@/features/directory/list-toolbar';
import { NameChips } from '@/features/directory/name-chips';
import { matchesSearch, personName } from '@/features/directory/text';
import { cn } from '@/lib/utils';
import type { User } from '@/api/types';
import { UserActions } from './components/user-actions';
import { UserFormDialog } from './components/user-form-dialog';
import { ResetPasswordDialog } from './components/reset-password-dialog';
import { GuestLinkDialog } from './components/guest-link-dialog';
import { LoadError } from '@/components/load-error';

/** Pill colour per role. */
const ROLE_TONE: Record<string, string> = {
    SUPER_ADMIN: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
    MANAGER: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
    USER: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
    GUEST: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
};
const ROLE_ORDER = ['SUPER_ADMIN', 'MANAGER', 'USER', 'GUEST'] as const;
const roleOf = (user: User) => (user.role === 'ADMIN' ? 'SUPER_ADMIN' : user.role);

/** Accounts the caller may manage: search, filters and one row per person. */
export function UsersList() {
    const { t } = useTranslation();
    const [showDeleted, setShowDeleted] = useState(false);
    const [search, setSearch] = useState('');
    const [site, setSite] = useState('all');
    const [role, setRole] = useState('all');
    const { data: users = [], isLoading, isLoadingError, refetch } = useUsers(showDeleted, true);
    const { data: sites = [] } = useSites();
    const showSites = sites.length > 1;

    const [isFormOpen, setIsFormOpen] = useState(false);
    const [isGuestDialogOpen, setIsGuestDialogOpen] = useState(false);
    const [userToEdit, setUserToEdit] = useState<User | undefined>(undefined);
    const [userToReset, setUserToReset] = useState<User | null>(null);

    // Everything but the role filter, so that each role shows how many people it would give.
    const matching = useMemo(
        () =>
            users
                .filter(
                    (user) =>
                        (site === 'all' || user.sites?.some((a) => String(a.siteId) === site)) &&
                        matchesSearch(search, user.fullname, user.username, user.email),
                )
                .sort((a, b) => personName(a).localeCompare(personName(b))),
        [users, site, search],
    );
    const shown = role === 'all' ? matching : matching.filter((user) => roleOf(user) === role);
    const roleTabs = [
        { value: 'all', label: t('userMgmt.page.everyone'), count: matching.length },
        ...ROLE_ORDER.filter((value) => users.some((user) => roleOf(user) === value)).map((value) => ({
            value: value as string,
            label: t(`userMgmt.page.rolePlural.${value}`),
            count: matching.filter((user) => roleOf(user) === value).length,
        })),
    ];

    const openForm = (user?: User) => {
        setUserToEdit(user);
        setIsFormOpen(true);
    };
    const clearFilters = () => {
        setSearch('');
        setSite('all');
        setRole('all');
    };

    return (
        <div className="space-y-4">
            <ListToolbar
                search={search}
                onSearchChange={setSearch}
                searchLabel={t('userMgmt.page.search')}
                sites={sites}
                site={site}
                onSiteChange={setSite}
            >
                <Button variant="outline" onClick={() => setIsGuestDialogOpen(true)}>
                    <Tv className="h-4 w-4" />
                    {t('userMgmt.page.guestLinks')}
                </Button>
                <Button onClick={() => openForm()}>
                    <Plus className="h-4 w-4" />
                    {t('users.addUser')}
                </Button>
            </ListToolbar>

            <Card className="gap-0 overflow-hidden py-0 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-3 py-2">
                    <div role="group" aria-label={t('userMgmt.page.filterByRole')} className="flex flex-wrap gap-1">
                        {roleTabs.map((tab) => (
                            <button
                                key={tab.value}
                                type="button"
                                aria-pressed={role === tab.value}
                                onClick={() => setRole(tab.value)}
                                className={cn(
                                    'rounded-md px-2.5 py-1.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                                    role === tab.value ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                )}
                            >
                                {tab.label} <span className="ml-0.5 font-normal tabular-nums opacity-80">{tab.count}</span>
                            </button>
                        ))}
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 px-2 text-sm text-muted-foreground">
                        <Checkbox checked={showDeleted} onCheckedChange={(checked) => setShowDeleted(checked === true)} />
                        {t('userMgmt.page.showDeleted')}
                    </label>
                </div>

                {isLoading ? (
                    <div className="space-y-4 p-4">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="flex items-center gap-3">
                                <Skeleton className="h-9 w-9 rounded-full" />
                                <Skeleton className="h-4 w-48" />
                                <Skeleton className="ml-auto h-5 w-24" />
                            </div>
                        ))}
                    </div>
                ) : isLoadingError ? (
                    <LoadError className="m-4" onRetry={refetch} />
                ) : shown.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                        {users.length === 0 ? (
                            <>
                                <UsersIcon className="mb-3 h-10 w-10 text-muted-foreground/40" />
                                <h3 className="font-semibold">{t('userMgmt.page.emptyTitle')}</h3>
                                <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('userMgmt.page.emptyBody')}</p>
                            </>
                        ) : (
                            <>
                                <SearchX className="mb-3 h-10 w-10 text-muted-foreground/40" />
                                <h3 className="font-semibold">{t('userMgmt.page.noMatch')}</h3>
                                <Button variant="outline" size="sm" className="mt-4" onClick={clearFilters}>{t('directory.clearFilters')}</Button>
                            </>
                        )}
                    </div>
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-transparent">
                                <TableHead className="pl-5">{t('userMgmt.page.columns.person')}</TableHead>
                                <TableHead>{t('userMgmt.page.columns.role')}</TableHead>
                                {showSites && <TableHead className="hidden md:table-cell">{t('userMgmt.page.columns.sites')}</TableHead>}
                                <TableHead className="hidden xl:table-cell">{t('userMgmt.page.columns.groups')}</TableHead>
                                <TableHead className="w-14"><span className="sr-only">{t('common.actions')}</span></TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {shown.map((user) => {
                                const name = personName(user);
                                const editable = !user.deletedAt && user.role !== 'GUEST';
                                const contact = user.email || user.username;
                                return (
                                    <TableRow key={user.id}>
                                        <TableCell className="py-2.5 pl-5">
                                            <div className={cn('flex items-center gap-3', user.deletedAt && 'opacity-60')}>
                                                <PersonAvatar person={user} className="size-9 [&_[data-slot=avatar-fallback]]:text-xs" />
                                                <div className="min-w-0 max-w-72">
                                                    <div className="flex items-center gap-2">
                                                        {editable ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => openForm(user)}
                                                                className="truncate rounded-sm text-left font-medium outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                                                            >
                                                                {name}
                                                            </button>
                                                        ) : (
                                                            <span className="truncate font-medium">{name}</span>
                                                        )}
                                                        {user.deletedAt && (
                                                            <span className="shrink-0 rounded-md bg-red-500/10 px-1.5 py-0.5 text-xs font-medium text-red-700 dark:text-red-400">
                                                                {t('users.status.deleted')}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {contact !== name && <p className="truncate text-xs text-muted-foreground">{contact}</p>}
                                                </div>
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            <span className={cn('inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', ROLE_TONE[roleOf(user)])}>
                                                {t(`profilePage.roleBadge.${roleOf(user)}`)}
                                            </span>
                                        </TableCell>
                                        {showSites && (
                                            <TableCell className="hidden md:table-cell">
                                                <NameChips
                                                    names={(user.sites ?? []).map((a) => a.site?.name ?? String(a.siteId))}
                                                    empty={t('userMgmt.page.noSite')}
                                                    moreLabel={t('userMgmt.page.allSitesOf', { name })}
                                                />
                                            </TableCell>
                                        )}
                                        <TableCell className="hidden xl:table-cell">
                                            <NameChips
                                                names={user.groups ?? []}
                                                empty={t('userMgmt.page.noGroup')}
                                                moreLabel={t('userMgmt.page.allGroupsOf', { name })}
                                                chipClassName="border text-muted-foreground"
                                            />
                                        </TableCell>
                                        <TableCell className="pr-3 text-right">
                                            <UserActions user={user} onEdit={openForm} onResetPassword={setUserToReset} />
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                )}
            </Card>

            <UserFormDialog open={isFormOpen} onOpenChange={setIsFormOpen} userToEdit={userToEdit} />
            <ResetPasswordDialog user={userToReset} open={!!userToReset} onOpenChange={(open) => !open && setUserToReset(null)} />
            <GuestLinkDialog open={isGuestDialogOpen} onOpenChange={setIsGuestDialogOpen} />
        </div>
    );
}
