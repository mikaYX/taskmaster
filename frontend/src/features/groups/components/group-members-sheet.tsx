import { useState, type ReactNode } from 'react';
import { Plus, Search, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Group, User } from '@/api/types';
import { getErrorMessage } from '@/api/http';
import { useGroupMembers, useAddGroupMembers, useRemoveGroupMembers, useSetGroupLead } from '@/hooks/use-groups';
import { useUsers } from '@/hooks/use-users';
import { useIsSuperAdmin } from '@/stores/auth-store';
import { cn } from '@/lib/utils';
import { PersonAvatar } from '@/features/todos/person-avatar';
import { matchesSearch, personName } from '@/features/directory/text';
import { LoadError } from '@/components/load-error';

interface GroupMembersSheetProps {
    group: Group | undefined;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

type Person = Pick<User, 'id' | 'username' | 'fullname' | 'email' | 'avatarUrl'>;

/** Members of a group: one search covers those already in it and those who can join. */
export function GroupMembersSheet({ group, open, onOpenChange }: GroupMembersSheetProps) {
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-[480px]">
                {group && <MembersPanel key={group.id} group={group} />}
            </SheetContent>
        </Sheet>
    );
}

function MembersPanel({ group }: { group: Group }) {
    const { t } = useTranslation();
    const isSuperAdmin = useIsSuperAdmin();
    const [search, setSearch] = useState('');
    const { data: members = [], isLoading, isLoadingError, refetch } = useGroupMembers(group.id);
    const { data: users = [] } = useUsers(false, true);
    const addMembers = useAddGroupMembers();
    const removeMembers = useRemoveGroupMembers();
    const setLead = useSetGroupLead();
    const pending = addMembers.isPending || removeMembers.isPending || setLead.isPending;

    const byName = (a: Person, b: Person) => personName(a).localeCompare(personName(b));
    const found = (person: Person) => matchesSearch(search, person.fullname, person.username, person.email);
    const onSite = (user: User) => user.sites?.some((a) => a.siteId === group.siteId) ?? false;

    const current = members.filter(found).sort((a, b) => Number(!!b.isLead) - Number(!!a.isLead) || byName(a, b));
    // People of the site first; only a super administrator may add someone from elsewhere.
    const candidates = users
        .filter((user) => user.role !== 'GUEST' && !members.some((m) => m.id === user.id) && (isSuperAdmin || onSite(user)))
        .filter(found)
        .sort((a, b) => Number(onSite(b)) - Number(onSite(a)) || byName(a, b));

    const notify = (success: string, failure: string) => ({
        onSuccess: () => void toast.success(t(success)),
        onError: (error: unknown) => void toast.error(getErrorMessage(error, t(failure))),
    });
    const add = (userId: number) =>
        addMembers.mutate(
            { id: group.id, dto: { userIds: [userId] } },
            notify('groupMgmt.members.toasts.added', 'groupMgmt.members.toasts.addFailed'),
        );
    const remove = (userId: number) =>
        removeMembers.mutate(
            { id: group.id, dto: { userIds: [userId] } },
            notify('groupMgmt.members.toasts.removed', 'groupMgmt.members.toasts.removeFailed'),
        );
    const toggleLead = (userId: number, isLead: boolean) =>
        setLead.mutate(
            { id: group.id, userId, isLead },
            notify(isLead ? 'groupMgmt.members.toasts.leadSet' : 'groupMgmt.members.toasts.leadRemoved', 'groupMgmt.members.toasts.leadFailed'),
        );

    return (
        <>
            <SheetHeader className="space-y-1 border-b px-5 py-4 pr-12">
                <SheetTitle className="truncate text-lg leading-tight">{group.name}</SheetTitle>
                <SheetDescription>{t('groupMgmt.members.leadHint')}</SheetDescription>
            </SheetHeader>
            <div className="border-b px-5 py-3">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={t('groupMgmt.members.searchPlaceholder')}
                        aria-label={t('groupMgmt.members.searchPlaceholder')}
                        className="pl-9"
                    />
                </div>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
                <PeopleSection title={t('groupMgmt.members.current')} count={current.length}>
                    {isLoading ? (
                        <Note>{t('groupMgmt.members.loading')}</Note>
                    ) : isLoadingError ? (
                        <LoadError onRetry={refetch} />
                    ) : current.length === 0 ? (
                        <Note>{search ? t('directory.noMatch') : t('groupMgmt.members.empty')}</Note>
                    ) : (
                        current.map((member) => (
                            <PersonRow
                                key={member.id}
                                person={member}
                                badge={
                                    member.isLead && (
                                        <span className="shrink-0 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                                            {t('groupMgmt.members.lead')}
                                        </span>
                                    )
                                }
                            >
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className={cn('h-8 w-8', member.isLead ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}
                                    title={t(member.isLead ? 'groupMgmt.members.removeLeadShort' : 'groupMgmt.members.makeLeadShort')}
                                    aria-label={t(member.isLead ? 'groupMgmt.members.removeLead' : 'groupMgmt.members.makeLead', { name: personName(member) })}
                                    aria-pressed={!!member.isLead}
                                    onClick={() => toggleLead(member.id, !member.isLead)}
                                    disabled={pending}
                                >
                                    <ShieldCheck className="h-4 w-4" />
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    title={t('groupMgmt.members.remove')}
                                    aria-label={t('groupMgmt.members.removeFrom', { name: personName(member) })}
                                    onClick={() => remove(member.id)}
                                    disabled={pending}
                                >
                                    <X className="h-4 w-4" />
                                </Button>
                            </PersonRow>
                        ))
                    )}
                </PeopleSection>

                <PeopleSection title={t('groupMgmt.members.addTitle')} count={candidates.length}>
                    {candidates.length === 0 ? (
                        <Note>{search ? t('directory.noMatch') : t('groupMgmt.members.noneToAdd')}</Note>
                    ) : (
                        candidates.map((user) => (
                            <PersonRow
                                key={user.id}
                                person={user}
                                badge={!onSite(user) && <span className="shrink-0 text-xs text-muted-foreground">{t('groupMgmt.members.otherSite')}</span>}
                            >
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 text-primary hover:text-primary"
                                    aria-label={t('groupMgmt.members.addPerson', { name: personName(user) })}
                                    onClick={() => add(user.id)}
                                    disabled={pending}
                                >
                                    <Plus className="h-4 w-4" />
                                    {t('groupMgmt.members.add')}
                                </Button>
                            </PersonRow>
                        ))
                    )}
                </PeopleSection>
            </div>
        </>
    );
}

function PeopleSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
    return (
        <section>
            <h4 className="px-2 pb-1 text-sm font-medium">
                {title} <span className="font-normal tabular-nums text-muted-foreground">{count}</span>
            </h4>
            {children}
        </section>
    );
}

function Note({ children }: { children: ReactNode }) {
    return <p className="px-2 py-3 text-sm text-muted-foreground">{children}</p>;
}

function PersonRow({ person, badge, children }: { person: Person; badge: ReactNode; children: ReactNode }) {
    return (
        <div className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50">
            <PersonAvatar person={person} className="size-8 [&_[data-slot=avatar-fallback]]:text-xs" />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{personName(person)}</span>
                    {badge}
                </div>
                <p className="truncate text-xs text-muted-foreground">{person.email || person.username}</p>
            </div>
            <div className="flex shrink-0 items-center">{children}</div>
        </div>
    );
}
