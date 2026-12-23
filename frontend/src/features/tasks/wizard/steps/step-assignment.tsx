import { useFormContext } from "react-hook-form";
import type { CreateTaskFormValues } from "../../schemas/task-creation.schema";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useQuery } from "@tanstack/react-query";
import { usersApi } from "@/api/users";
import { groupsApi } from "@/api/groups";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "@/stores/auth-store";
import { useSiteStore } from "@/stores/site-store";
import { isOfSites, isTeamOfSites } from "@/lib/site-members";


/** `siteId`: the site of the task being edited; a new one goes to the selected site. */
export function StepAssignment({ siteId }: { siteId?: number }) {
    const { t } = useTranslation();
    const { control, watch } = useFormContext<CreateTaskFormValues>();
    const userIds = watch("userIds") || [];
    const groupIds = watch("groupIds") || [];

    const selectedSite = useSiteStore((s) => s.currentSiteId);
    const ownSites = useAuthStore((s) => s.sites);
    const site = siteId ?? selectedSite ?? (ownSites.find((s) => s.isDefault) ?? ownSites[0])?.siteId;

    const { data: allUsers = [], isLoading: isLoadingUsers } = useQuery({
        queryKey: ['users'],
        queryFn: async () => {
            const res = await usersApi.getAll();
            return Array.isArray(res) ? res : [];
        }
    });

    const { data: allGroups = [], isLoading: isLoadingGroups } = useQuery({
        queryKey: ['groups'],
        queryFn: async () => {
            const res = await groupsApi.getAll();
            return Array.isArray(res) ? res : [];
        }
    });

    // What is already chosen stays in view.
    const users = allUsers.filter((u) => userIds.includes(u.id) || isOfSites(u, [site]));
    const groups = allGroups.filter((g) => groupIds.includes(g.id) || isTeamOfSites(g, [site]));

    return (
        <div className="space-y-6">
            <Tabs defaultValue="users" className="w-full">
                <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="users">{t('taskWizard.assignment.usersTab', { n: userIds.length })}</TabsTrigger>
                    <TabsTrigger value="groups">{t('taskWizard.assignment.groupsTab', { n: groupIds.length })}</TabsTrigger>
                </TabsList>

                <TabsContent value="users" className="min-h-[200px] rounded-xl border bg-muted/10 p-4">
                    <FormField
                        control={control}
                        name="userIds"
                        render={() => (
                            <FormItem>
                                <div className="mb-4">
                                    <FormLabel className="text-base">{t('taskWizard.assignment.assignToUsers')}</FormLabel>
                                </div>
                                <ScrollArea className="h-[200px]">
                                    {isLoadingUsers ? (
                                        <div className="space-y-2 p-2">
                                            <Skeleton className="h-8 w-full" />
                                            <Skeleton className="h-8 w-full" />
                                            <Skeleton className="h-8 w-full" />
                                        </div>
                                    ) : users.length === 0 ? (
                                        <div className="p-4 text-center text-muted-foreground text-sm">
                                            {t('taskWizard.assignment.noUsers')}
                                        </div>
                                    ) : (
                                        users.map((user) => (
                                            <FormField
                                                key={user.id}
                                                control={control}
                                                name="userIds"
                                                render={({ field }) => {
                                                    return (
                                                        <FormItem
                                                            key={user.id}
                                                            className="mb-2 flex flex-row items-start space-x-3 space-y-0 rounded-lg border p-2.5 transition-colors hover:bg-accent/40 has-[[data-state=checked]]:border-primary/40 has-[[data-state=checked]]:bg-primary/5"
                                                        >
                                                            <FormControl>
                                                                <Checkbox
                                                                    checked={field.value?.includes(user.id)}
                                                                    onCheckedChange={(checked) => {
                                                                        return checked
                                                                            ? field.onChange([...field.value, user.id])
                                                                            : field.onChange(
                                                                                field.value?.filter(
                                                                                    (value) => value !== user.id
                                                                                )
                                                                            )
                                                                    }}
                                                                />
                                                            </FormControl>
                                                            <FormLabel className="font-normal cursor-pointer flex-1">
                                                                {user.fullname || user.username}
                                                            </FormLabel>
                                                        </FormItem>
                                                    )
                                                }}
                                            />
                                        )))}
                                </ScrollArea>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                </TabsContent>

                <TabsContent value="groups" className="min-h-[200px] rounded-xl border bg-muted/10 p-4">
                    <FormField
                        control={control}
                        name="groupIds"
                        render={() => (
                            <FormItem>
                                <div className="mb-4">
                                    <FormLabel className="text-base">{t('taskWizard.assignment.assignToGroups')}</FormLabel>
                                </div>
                                <ScrollArea className="h-[200px]">
                                    {isLoadingGroups ? (
                                        <div className="space-y-2 p-2">
                                            <Skeleton className="h-8 w-full" />
                                            <Skeleton className="h-8 w-full" />
                                            <Skeleton className="h-8 w-full" />
                                        </div>
                                    ) : groups.length === 0 ? (
                                        <div className="p-4 text-center text-muted-foreground text-sm">
                                            {t('taskWizard.assignment.noGroups')}
                                        </div>
                                    ) : (
                                        groups.map((group) => (
                                            <FormField
                                                key={group.id}
                                                control={control}
                                                name="groupIds"
                                                render={({ field }) => {
                                                    return (
                                                        <FormItem
                                                            key={group.id}
                                                            className="mb-2 flex flex-row items-start space-x-3 space-y-0 rounded-lg border p-2.5 transition-colors hover:bg-accent/40 has-[[data-state=checked]]:border-primary/40 has-[[data-state=checked]]:bg-primary/5"
                                                        >
                                                            <FormControl>
                                                                <Checkbox
                                                                    checked={field.value?.includes(group.id)}
                                                                    onCheckedChange={(checked) => {
                                                                        return checked
                                                                            ? field.onChange([...field.value, group.id])
                                                                            : field.onChange(
                                                                                field.value?.filter(
                                                                                    (value) => value !== group.id
                                                                                )
                                                                            )
                                                                    }}
                                                                />
                                                            </FormControl>
                                                            <FormLabel className="font-normal cursor-pointer flex-1">
                                                                {group.name}
                                                            </FormLabel>
                                                        </FormItem>
                                                    )
                                                }}
                                            />
                                        )))}
                                </ScrollArea>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                </TabsContent>
            </Tabs>
        </div>
    );
}
