import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import type { CredentialsEmailStatus, Group, User } from '@/api/types';
import { getErrorMessage } from '@/api/http';
import { useCreateUser, useCredentialsEmailAvailable, useUpdateUser } from '@/hooks/use-users';
import { useGroups } from '@/hooks/use-groups';
import { useSites } from '@/hooks/use-sites';
import { useIsSuperAdmin } from '@/stores/auth-store';
import { useSiteStore } from '@/stores/site-store';
import { generateTemporaryPassword } from '@/lib/password-policy';
import { cn } from '@/lib/utils';
import { PersonAvatar } from '@/features/todos/person-avatar';
import { Checklist } from '@/features/directory/checklist';
import { FormDialogContent, FormDialogFooter } from '@/features/directory/form-dialog';
import { personName } from '@/features/directory/text';
import { NewPasswordDialog } from './new-password-dialog';

const userSchema = z.object({
    // Translation keys: FormMessage translates them when displayed.
    firstname: z.string().min(1, 'userMgmt.validation.firstNameRequired'),
    lastname: z.string().min(1, 'userMgmt.validation.lastNameRequired'),
    email: z.string().email('userMgmt.validation.invalidEmail'),
    role: z.enum(['SUPER_ADMIN', 'MANAGER', 'USER'] as const),
    siteIds: z.array(z.number()),
    groupIds: z.array(z.number()),
    sendEmail: z.boolean(),
});

type UserFormValues = z.infer<typeof userSchema>;

const ROLES = [
    { value: 'USER', key: 'user' },
    { value: 'MANAGER', key: 'manager' },
    { value: 'SUPER_ADMIN', key: 'superAdmin' },
] as const;

type Site = { id: number; name: string };
type CreatedAccount = { password: string; username: string; emailStatus?: CredentialsEmailStatus };

interface UserFormDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    userToEdit?: User;
}

export function UserFormDialog({ open, onOpenChange, userToEdit }: UserFormDialogProps) {
    const { t } = useTranslation();
    const sites = useSites();
    const groups = useGroups(true, true);
    const [created, setCreated] = useState<CreatedAccount | null>(null);
    const [showPassword, setShowPassword] = useState(false);

    return (
        <>
            <Dialog open={open} onOpenChange={onOpenChange}>
                <FormDialogContent
                    leading={
                        userToEdit ? (
                            <PersonAvatar person={userToEdit} className="size-10 [&_[data-slot=avatar-fallback]]:text-sm" />
                        ) : (
                            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                                <UserPlus className="h-5 w-5" />
                            </span>
                        )
                    }
                    title={userToEdit ? personName(userToEdit) : t('userMgmt.form.createTitle')}
                    description={userToEdit ? t('userMgmt.form.editDescription') : t('userMgmt.form.createDescription')}
                >
                    {sites.isLoading || groups.isLoading ? (
                        <div className="space-y-4 p-6">
                            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)}
                        </div>
                    ) : (
                        // The form lives as long as the window: each opening starts from the account as it is now.
                        <UserForm
                            user={userToEdit}
                            sites={sites.data ?? []}
                            groups={groups.data ?? []}
                            onClose={() => onOpenChange(false)}
                            onCreated={(account) => {
                                setCreated(account);
                                setShowPassword(true);
                            }}
                        />
                    )}
                </FormDialogContent>
            </Dialog>

            {created && (
                <NewPasswordDialog
                    open={showPassword}
                    onOpenChange={(next) => {
                        setShowPassword(next);
                        if (!next) setCreated(null);
                    }}
                    password={created.password}
                    username={created.username}
                    emailStatus={created.emailStatus}
                />
            )}
        </>
    );
}

interface UserFormProps {
    user?: User;
    sites: Site[];
    groups: Group[];
    onClose: () => void;
    onCreated: (account: CreatedAccount) => void;
}

function UserForm({ user, sites, groups, onClose, onCreated }: UserFormProps) {
    const { t } = useTranslation();
    const createUser = useCreateUser();
    const updateUser = useUpdateUser();
    const isSuperAdmin = useIsSuperAdmin();
    const currentSiteId = useSiteStore((s) => s.currentSiteId);

    const emailAvailability = useCredentialsEmailAvailable(!user);
    const emailAvailable = emailAvailability.data?.available === true;
    // Known only once the check answered; an unreachable check is treated as not active.
    const emailCheckDone = emailAvailability.isSuccess || emailAvailability.isError;

    // Sites and groups outside the caller's reach are not listed here; the server keeps them.
    const knownSite = (id: number) => sites.some((site) => site.id === id);
    const initialSites = user
        ? (user.sites ?? []).map((a) => a.siteId).filter(knownSite)
        : [sites.find((site) => site.id === currentSiteId) ?? sites[0]].flatMap((site) => site?.id ?? []);
    const initialGroups = user?.groupIds ?? [];
    const choosesSites = sites.length > 1;

    const [firstname = '', ...rest] = (user?.fullname ?? '').split(' ');
    const form = useForm<UserFormValues>({
        resolver: zodResolver(userSchema),
        defaultValues: {
            firstname,
            lastname: rest.join(' '),
            email: user?.email ?? user?.username ?? '',
            role: user?.role === 'ADMIN' ? 'SUPER_ADMIN' : user?.role === 'GUEST' ? 'USER' : (user?.role ?? 'USER'),
            siteIds: initialSites,
            groupIds: initialGroups,
            sendEmail: true,
        },
    });
    const siteIds = useWatch({ control: form.control, name: 'siteIds' });

    // A group belongs to one site: the choice follows the ticked sites. A group
    // joined without being attached to its site stays listed, to be able to leave it.
    const isOffered = (group: Group) =>
        !choosesSites ||
        siteIds.includes(group.siteId) ||
        (initialGroups.includes(group.id) && !initialSites.includes(group.siteId));
    const offeredGroups = groups.filter(isOffered);
    const isKept = (id: number) => {
        const group = groups.find((g) => g.id === id);
        return !group || isOffered(group);
    };
    const groupSections = sites
        .map((site) => ({
            key: site.id,
            label: site.name,
            options: offeredGroups.filter((g) => g.siteId === site.id).map((g) => ({ id: g.id, label: g.name })),
        }))
        .filter((section) => section.options.length > 0);

    const handleSubmit = (values: UserFormValues) => {
        if (choosesSites && values.siteIds.length === 0) {
            form.setError('siteIds', { message: 'userMgmt.validation.siteRequired' });
            return;
        }
        const fullname = `${values.firstname} ${values.lastname}`.trim();
        const email = values.email.toLowerCase();
        const groupIds = values.groupIds.filter(isKept);

        if (user) {
            updateUser.mutate(
                { id: user.id, dto: { email, fullname, role: values.role, siteIds: choosesSites ? values.siteIds : undefined, groupIds } },
                {
                    onError: (error) => toast.error(getErrorMessage(error, t('userMgmt.form.updateFailed'))),
                    onSuccess: onClose,
                },
            );
            return;
        }

        const password = generateTemporaryPassword();
        const sendEmail = emailAvailable && values.sendEmail;
        createUser.mutate(
            {
                username: email,
                email,
                fullname,
                role: values.role,
                password,
                siteIds: values.siteIds.length > 0 ? values.siteIds : undefined,
                groupIds: groupIds.length > 0 ? groupIds : undefined,
                sendEmail: sendEmail || undefined,
            },
            {
                onError: (error) => toast.error(getErrorMessage(error, t('userMgmt.form.createFailed'))),
                onSuccess: (account) => {
                    onCreated({
                        password,
                        username: email,
                        // Email unavailable: tell the admin to hand the password over directly.
                        emailStatus: sendEmail ? account.credentialsEmail : emailAvailable ? undefined : 'NOT_ACTIVE',
                    });
                    onClose();
                },
            },
        );
    };

    const siteError = form.formState.errors.siteIds?.message;

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(handleSubmit)} className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <FormField
                            control={form.control}
                            name="firstname"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>{t('userMgmt.form.firstName')}</FormLabel>
                                    <FormControl><Input placeholder={t('userMgmt.form.firstNamePlaceholder')} {...field} /></FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="lastname"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>{t('userMgmt.form.lastName')}</FormLabel>
                                    <FormControl><Input placeholder={t('userMgmt.form.lastNamePlaceholder')} {...field} /></FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="email"
                            render={({ field }) => (
                                <FormItem className="sm:col-span-2">
                                    <FormLabel>{t('userMgmt.form.email')}</FormLabel>
                                    <FormControl><Input type="email" placeholder={t('userMgmt.form.emailPlaceholder')} {...field} /></FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    </div>

                    <FormField
                        control={form.control}
                        name="role"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>{t('userMgmt.form.role')}</FormLabel>
                                <RadioGroup
                                    value={field.value}
                                    onValueChange={field.onChange}
                                    aria-label={t('userMgmt.form.role')}
                                    className={cn('gap-2', isSuperAdmin ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}
                                >
                                    {ROLES.filter((role) => role.value !== 'SUPER_ADMIN' || isSuperAdmin).map((role) => (
                                        <label
                                            key={role.value}
                                            className="flex cursor-pointer gap-2.5 rounded-lg border p-3 transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                                        >
                                            <RadioGroupItem
                                                value={role.value}
                                                aria-label={t(`userMgmt.form.roles.${role.key}`)}
                                                className="mt-0.5 shrink-0"
                                            />
                                            <span className="space-y-1">
                                                <span className="block text-sm font-medium leading-tight">{t(`userMgmt.form.roles.${role.key}`)}</span>
                                                <span className="block text-xs text-muted-foreground">{t(`userMgmt.form.roleHints.${role.key}`)}</span>
                                            </span>
                                        </label>
                                    ))}
                                </RadioGroup>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    <div className={cn('grid gap-4', choosesSites && 'sm:grid-cols-2')}>
                        {choosesSites && (
                            <Checklist
                                label={t('userMgmt.form.sites')}
                                sections={[{ key: 'sites', options: sites.map((site) => ({ id: site.id, label: site.name })) }]}
                                selected={siteIds}
                                onChange={(ids) => {
                                    form.setValue('siteIds', ids, { shouldDirty: true });
                                    if (ids.length > 0) form.clearErrors('siteIds');
                                }}
                                empty=""
                                error={siteError && t(siteError)}
                            />
                        )}
                        <FormField
                            control={form.control}
                            name="groupIds"
                            render={({ field }) => (
                                <Checklist
                                    label={t('userMgmt.form.groupsOptional')}
                                    sections={groupSections}
                                    selected={field.value.filter((id) => offeredGroups.some((g) => g.id === id))}
                                    // Keep what is not listed (groups of other sites), see isKept.
                                    onChange={(ids) =>
                                        field.onChange([...field.value.filter((id) => !offeredGroups.some((g) => g.id === id)), ...ids])
                                    }
                                    empty={t(choosesSites && siteIds.length === 0 ? 'userMgmt.form.pickSiteFirst' : 'userMgmt.form.noGroupsOnSite')}
                                />
                            )}
                        />
                        {choosesSites && (
                            <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">{t('userMgmt.form.sitesHint')}</p>
                        )}
                    </div>

                    {!user && emailCheckDone && (
                        emailAvailable ? (
                            <FormField
                                control={form.control}
                                name="sendEmail"
                                render={({ field }) => (
                                    <label className="flex items-start gap-3 text-sm">
                                        <Checkbox checked={field.value} onCheckedChange={(next) => field.onChange(next === true)} className="mt-0.5" />
                                        <span>
                                            {t('userMgmt.form.sendEmail')}
                                            <span className="block text-muted-foreground">{t('userMgmt.form.sendEmailHint')}</span>
                                        </span>
                                    </label>
                                )}
                            />
                        ) : (
                            <p role="note" className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">
                                {t('userMgmt.form.emailInactive')}
                            </p>
                        )
                    )}
                </div>
                <FormDialogFooter
                    onCancel={onClose}
                    submitLabel={t(user ? 'userMgmt.form.update' : 'userMgmt.form.create')}
                    pending={createUser.isPending || updateUser.isPending}
                />
            </form>
        </Form>
    );
}
