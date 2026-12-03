import { useFormContext } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { BellRing } from "lucide-react";
import type { NotificationChannel, TaskEscalationDto } from "@/api/notifications";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { CreateTaskFormValues } from "../../schemas/task-creation.schema";

export const EMPTY_ESCALATION: TaskEscalationDto = {
    enabled: false, delayHours: 24, emailUserIds: [], emailGroupIds: [], emailCustom: [], channelIds: [],
};

/** E-mail and push reach a person: only shared channels can receive an escalation as such. */
const isTeamChannel = (channel: NotificationChannel) => channel.type !== 'EMAIL' && channel.type !== 'PUSH';

function ChoiceList({ title, options, selected, onChange }: {
    title: string; options: { id: number; label: string }[]; selected: number[]; onChange: (ids: number[]) => void;
}) {
    if (options.length === 0) return null;
    return <fieldset className="space-y-2">
        <legend className="text-xs text-muted-foreground">{title}</legend>
        <div className="max-h-32 space-y-1 overflow-y-auto rounded border p-2">
            {options.map(option => <Label key={option.id} className="flex items-center gap-2 py-1 font-normal">
                <Checkbox checked={selected.includes(option.id)} onCheckedChange={checked => onChange(checked === true ? [...selected, option.id] : selected.filter(id => id !== option.id))} />
                {option.label}
            </Label>)}
        </div>
    </fieldset>;
}

export function EscalationSection({ channels, users, groups }: {
    channels: NotificationChannel[];
    users: { id: number; username: string; fullname?: string | null }[];
    groups: { id: number; name: string }[];
}) {
    const { t } = useTranslation();
    const { watch, setValue } = useFormContext<CreateTaskFormValues>();
    const value = watch("escalation") ?? EMPTY_ESCALATION;
    const update = (change: Partial<TaskEscalationDto>) =>
        setValue("escalation", { ...value, ...change }, { shouldDirty: true });
    const hasTarget = value.emailUserIds.length + value.emailGroupIds.length + value.emailCustom.length + value.channelIds.length > 0;

    return <Card className={`border-2 transition-colors ${value.enabled ? 'border-primary' : 'border-transparent dark:border-border'}`}>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <div className="flex items-center space-x-3">
                <BellRing aria-hidden="true" className="h-5 w-5 text-orange-500" />
                <div>
                    <CardTitle className="text-base">{t('taskWizard.escalation.title')}</CardTitle>
                    <CardDescription className="text-xs">{t('taskWizard.escalation.description')}</CardDescription>
                </div>
            </div>
            <Switch aria-label={t('taskWizard.escalation.title')} checked={value.enabled} onCheckedChange={enabled => update({ enabled })} />
        </CardHeader>
        {value.enabled && <CardContent className="space-y-4 border-t pt-4">
            <div className="space-y-2">
                <Label htmlFor="escalation-delay">{t('taskWizard.escalation.delay')}</Label>
                <Input id="escalation-delay" type="number" min={1} max={720} className="w-32" value={value.delayHours || ''}
                    onChange={event => update({ delayHours: Number(event.target.value) })}
                    onBlur={() => update({ delayHours: Math.min(720, Math.max(1, Math.round(value.delayHours) || 24)) })} />
                <p className="text-xs text-muted-foreground">{t('taskWizard.escalation.delayHint')}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <ChoiceList title={t('taskWizard.notifications.selectUsers')} options={users.map(user => ({ id: user.id, label: user.fullname || user.username }))} selected={value.emailUserIds} onChange={emailUserIds => update({ emailUserIds })} />
                <ChoiceList title={t('taskWizard.notifications.selectGroups')} options={groups.map(group => ({ id: group.id, label: group.name }))} selected={value.emailGroupIds} onChange={emailGroupIds => update({ emailGroupIds })} />
                <ChoiceList title={t('taskWizard.escalation.teamChannels')} options={channels.filter(isTeamChannel).map(channel => ({ id: channel.id, label: channel.name }))} selected={value.channelIds} onChange={channelIds => update({ channelIds })} />
            </div>
            <div className="space-y-2">
                <Label htmlFor="escalation-emails">{t('taskWizard.notifications.customEmails')}</Label>
                <Input id="escalation-emails" placeholder={t('taskWizard.notifications.customEmailsPlaceholder')} defaultValue={value.emailCustom.join(', ')}
                    onBlur={event => update({ emailCustom: event.target.value.split(',').map(email => email.trim()).filter(Boolean) })} />
            </div>
            {!hasTarget && <p role="alert" className="text-sm text-destructive">{t('taskWizard.escalation.noRecipient')}</p>}
        </CardContent>}
    </Card>;
}
