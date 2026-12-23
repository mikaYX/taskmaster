import { Outlet } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/app-sidebar';
import { AppHeader } from '@/components/app-header';
import { NoSiteNotice } from '@/components/no-site-notice';
import { TodoFab } from '@/components/todos/todo-fab';
import { TodoOpenReminder } from '@/components/todos/todo-open-reminder';
import { PasskeyOnboardingModal } from '@/features/auth/components/passkey-onboarding-modal';
import { ChangePasswordDialog } from '@/features/profile/components/change-password-dialog';
import { MfaSetupDialog } from '@/features/profile/components/mfa-setup-dialog';
import { useAuthStore } from '@/stores';
import { declinePasskeyPrompt, isPasskeyPromptDeclined } from '@/lib/passkey-prompt';
import { useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authKeys } from '@/hooks/use-auth';
import { usePublicBranding } from '@/hooks/use-public-branding';
import { useUIStore } from '@/stores/ui-store';
import { ScrollArea } from '@/components/ui/scroll-area';

interface AppLayoutProps {
    titleKey?: string;
    subtitleKey?: string;
}

/**
 * App Layout.
 * 
 * Main layout with sidebar + header.
 * Based on Figma reference.
 */
export function AppLayout({ titleKey, subtitleKey }: AppLayoutProps) {
    const { isAuthenticated, passkeysEnabled, passkeyPolicy, hasPasskey, role, mustChangePassword, mfaPolicy, hasMfa, userId } = useAuthStore();
    const queryClient = useQueryClient();
    const { isTvMode, setIsTvMode } = useUIStore();
    const [isDismissed, setIsDismissed] = useState(() => !!sessionStorage.getItem('passkey_setup_dismissed'));
    // "No thanks" is remembered for good; only an optional policy can be refused. Read at each
    // render because the user id is not known yet on the very first one.
    const [, refreshDeclined] = useState(0);
    const isDeclined = isPasskeyPromptDeclined(userId);

    useEffect(() => {
        if (role === 'GUEST' && !isTvMode) {
            setIsTvMode(true);
        }
    }, [role, isTvMode, setIsTvMode]);
    // A TV account never gets the navigation, whatever the UI mode says.
    const showChrome = role !== 'GUEST' && !isTvMode;
    const { getSettingAsBool } = usePublicBranding();
    const showTodos = getSettingAsBool('addons.todolist.enabled');

    const showForcedPasswordChange = Boolean(isAuthenticated && mustChangePassword);

    // The password change comes first, then MFA, then the passkey prompt.
    // The dialog stays open until the recovery codes, shown once, have been read.
    const [isReadingMfaCodes, setIsReadingMfaCodes] = useState(false);
    const showForcedMfaSetup = Boolean(
        isAuthenticated && !mustChangePassword && ((mfaPolicy === 'required' && !hasMfa) || isReadingMfaCodes)
    );

    const showPasskeyModal = Boolean(
        isAuthenticated &&
        !mustChangePassword &&
        !showForcedMfaSetup &&
        passkeysEnabled &&
        !hasPasskey &&
        passkeyPolicy !== 'disabled' &&
        !((isDismissed || isDeclined) && passkeyPolicy === 'optional')
    );

    // The API refuses everything until the compulsory steps are done: the page is
    // mounted afterwards, and what was refused meanwhile is read again.
    const isBlocked = showForcedPasswordChange || showForcedMfaSetup || (showPasskeyModal && passkeyPolicy === 'required');
    const wasBlocked = useRef(isBlocked);
    useEffect(() => {
        if (wasBlocked.current && !isBlocked) void queryClient.invalidateQueries();
        wasBlocked.current = isBlocked;
    }, [isBlocked, queryClient]);

    const handleMfaSetupDone = () => {
        useAuthStore.setState({ hasMfa: true });
        setIsReadingMfaCodes(false);
        void queryClient.invalidateQueries({ queryKey: authKeys.session });
    };

    const handleOpenChange = (open: boolean) => {
        if (!open && passkeyPolicy === 'optional') {
            sessionStorage.setItem('passkey_setup_dismissed', 'true');
            setIsDismissed(true);
        }
    };

    const handleDecline = () => {
        declinePasskeyPrompt(userId);
        refreshDeclined((n) => n + 1);
    };

    return (
        <SidebarProvider defaultOpen={!isTvMode} className="h-full overflow-hidden">
            {showChrome && <AppSidebar />}
            <SidebarInset className="overflow-hidden">
                {showChrome && <AppHeader titleKey={titleKey} subtitleKey={subtitleKey} showNotifications={showTodos} />}
                <main className="flex-1 overflow-hidden min-h-0">
                    {/* Radix lays its content out as a table, which lets wide content stretch the page past the screen. */}
                    <ScrollArea className="h-full w-full [&_[data-slot=scroll-area-viewport]>div]:!block">
                        <div className={cn(isTvMode ? "p-0" : "p-4")}>
                            {!isBlocked && <NoSiteNotice />}
                            {!isBlocked && <Outlet />}
                        </div>
                    </ScrollArea>
                </main>
            </SidebarInset>

            {showTodos && showChrome && !isBlocked && <TodoFab />}
            {showTodos && showChrome && !isBlocked && <TodoOpenReminder />}

            <ChangePasswordDialog
                forced
                open={showForcedPasswordChange}
                onOpenChange={() => { /* closed by the store once the password is changed */ }}
            />

            {showForcedMfaSetup && (
                <MfaSetupDialog
                    open
                    forced
                    isEnforced
                    hasExistingMfa={false}
                    onEnabled={() => setIsReadingMfaCodes(true)}
                    onOpenChange={handleMfaSetupDone}
                />
            )}

            {passkeyPolicy !== 'disabled' && (
                <PasskeyOnboardingModal
                    open={showPasskeyModal}
                    onOpenChange={handleOpenChange}
                    policy={passkeyPolicy}
                    onDecline={handleDecline}
                />
            )}
        </SidebarProvider>
    );
}

