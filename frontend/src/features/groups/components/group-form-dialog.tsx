import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { Group, User } from '@/api/types';
import { getErrorMessage } from '@/api/http';
import { useAddGroupMembers, useCreateGroup, useUpdateGroup } from '@/hooks/use-groups';
import { useSites } from '@/hooks/use-sites';
import { useUsers } from '@/hooks/use-users';
import { useSiteStore } from '@/stores/site-store';
import { cn } from '@/lib/utils';
import { PersonAvatar } from '@/features/todos/person-avatar';
import { Checklist } from '@/features/directory/checklist';
import { FormDialogContent, FormDialogFooter } from '@/features/directory/form-dialog';
import { personName } from '@/features/directory/text';

const groupSchema = z.object({
    name: z.string().min(3, 'groupMgmt.validation.nameMin3'),
    description: z.string().optional(),
    siteId: z.number().optional(),
    memberIds: z.array(z.number()),
});

type GroupFormValues = z.infer<typeof groupSchema>;

interface GroupFormDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    groupToEdit?: Group;
    onManageMembers: (group: Group) => void;
}

export function GroupFormDialog({ open, onOpenChange, groupToEdit, onManageMembers }: GroupFormDialogProps) {
    const { t } = useTranslation();
    const sites = useSites();
    // The accounts the caller may manage: the same ones the server accepts as members.
    const users = useUsers(false, true, open && !groupToEdit);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <FormDialogContent
                leading={
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <UsersRound className="h-5 w-5" />
                    </span>
                }
                title={groupToEdit ? groupToEdit.name : t('groupMgmt.form.createTitle')}
                description={groupToEdit ? t('groupMgmt.form.editDescription') : t('groupMgmt.form.createDescription')}
            >
                {sites.isLoading || users.isLoading ? (
                    <div className="space-y-4 p-6">
                        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)}
                    </div>
                ) : (
                    <GroupForm
                        group={groupToEdit}
                        sites={sites.data ?? []}
                        users={users.data ?? []}
                        onClose={() => onOpenChange(false)}
                        onManageMembers={onManageMembers}
                    />
                )}
            </FormDialogContent>
        </Dialog>
    );
}

interface GroupFormProps {
    group?: Group;
    sites: Array<{ id: number; name: string }>;
    users: User[];
    onClose: () => void;
    onManageMembers: (group: Group) => void;
}

function GroupForm({ group, sites, users, onClose, onManageMembers }: GroupFormProps) {
    const { t } = useTranslation();
    const createGroup = useCreateGroup();
    const updateGroup = useUpdateGroup();
    const addMembers = useAddGroupMembers();
    const currentSiteId = useSiteStore((s) => s.currentSiteId);
    const choosesSite = sites.length > 1;

    const form = useForm<GroupFormValues>({
        resolver: zodResolver(groupSchema),
        defaultValues: {
            name: group?.name ?? '',
            description: group?.description ?? '',
            siteId: group?.siteId ?? (sites.find((site) => site.id === currentSiteId) ?? sites[0])?.id,
            memberIds: [],
        },
    });
    const siteId = useWatch({ control: form.control, name: 'siteId' });

    // Only people who work on the site of the group are offered.
    const candidates = users
        .filter((user) => user.role !== 'GUEST' && user.sites?.some((a) => a.siteId === siteId))
        .sort((a, b) => personName(a).localeCompare(personName(b)));

    const handleSubmit = ({ memberIds, ...values }: GroupFormValues) => {
        if (group) {
            updateGroup.mutate(
                { id: group.id, dto: values },
                {
                    onError: (error) => toast.error(getErrorMessage(error, t('groupMgmt.form.updateFailed'))),
                    onSuccess: onClose,
                },
            );
            return;
        }
        const userIds = memberIds.filter((id) => candidates.some((user) => user.id === id));
        createGroup.mutate(values, {
            onError: (error) => toast.error(getErrorMessage(error, t('groupMgmt.form.createFailed'))),
            onSuccess: async (created) => {
                if (userIds.length > 0) {
                    // The group exists from here on: a failure only concerns its members.
                    await addMembers
                        .mutateAsync({ id: created.id, dto: { userIds } })
                        .catch(() => toast.error(t('groupMgmt.form.membersFailed')));
                }
                onClose();
            },
        });
    };

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(handleSubmit)} className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
                    <div className={cn('grid gap-4', choosesSite && 'sm:grid-cols-2')}>
                        <FormField
                            control={form.control}
                            name="name"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>{t('groupMgmt.form.name')}</FormLabel>
                                    <FormControl><Input placeholder={t('groupMgmt.form.namePlaceholder')} {...field} /></FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        {choosesSite && (
                            <FormField
                                control={form.control}
                                name="siteId"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>{t('groupMgmt.form.site')}</FormLabel>
                                        <Select
                                            onValueChange={(val) => field.onChange(parseInt(val, 10))}
                                            value={field.value ? String(field.value) : ''}
                                        >
                                            <FormControl>
                                                <SelectTrigger className="w-full">
                                                    <SelectValue placeholder={t('groupMgmt.form.selectSite')} />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                {sites.map((site) => (
                                                    <SelectItem key={site.id} value={String(site.id)}>{site.name}</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        )}
                    </div>

                    <FormField
                        control={form.control}
                        name="description"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>{t('groupMgmt.form.description')}</FormLabel>
                                <FormControl>
                                    <Textarea
                                        rows={2}
                                        placeholder={t('groupMgmt.form.descriptionPlaceholder')}
                                        className="min-h-16 resize-none"
                                        {...field}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    {group ? (
                        <div className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3">
                            <span className="text-sm">{t('groupMgmt.members.count', { n: group.memberCount ?? 0 })}</span>
                            <Button type="button" variant="outline" size="sm" onClick={() => onManageMembers(group)}>
                                {t('groupMgmt.actions.manageMembers')}
                            </Button>
                        </div>
                    ) : (
                        <FormField
                            control={form.control}
                            name="memberIds"
                            render={({ field }) => (
                                <Checklist
                                    label={t('groupMgmt.form.membersOptional')}
                                    sections={[{
                                        key: 'people',
                                        options: candidates.map((user) => ({
                                            id: user.id,
                                            label: personName(user),
                                            detail: user.email ?? user.username,
                                            leading: <PersonAvatar person={user} className="size-7 [&_[data-slot=avatar-fallback]]:text-[10px]" />,
                                        })),
                                    }]}
                                    selected={field.value.filter((id) => candidates.some((user) => user.id === id))}
                                    onChange={field.onChange}
                                    empty={t('groupMgmt.form.nobodyOnSite')}
                                    hint={t('groupMgmt.form.membersHint')}
                                />
                            )}
                        />
                    )}
                </div>
                <FormDialogFooter
                    onCancel={onClose}
                    submitLabel={t(group ? 'groupMgmt.form.update' : 'groupMgmt.form.create')}
                    pending={createGroup.isPending || updateGroup.isPending || addMembers.isPending}
                />
            </form>
        </Form>
    );
}
