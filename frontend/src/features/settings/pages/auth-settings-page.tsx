import { useEffect, useRef, useState } from 'react';

import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useSettings } from '../hooks/use-settings';
import { settingsApi } from '@/api/settings';
import { authSettingsSchema } from '../schemas/settings-schemas';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Loader2, Key, Minus, Plus, Shield, Smartphone, Clock, Info, CheckCircle2, User, Laptop, Mail, Settings, Lock, ShieldCheck, UserCog, AlertTriangle, Building2, Globe, KeySquare, Network } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { TooltipProvider } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import { LoadError } from '@/components/load-error';

type AuthCapabilities = Record<string, { implemented: boolean; configured: boolean; enabled: boolean; effectiveEnabled: boolean }> | null;
type AuthTestResults = Record<string, { status: 'idle' | 'testing' | 'success' | 'error' | 'timeout'; message?: string }>;
interface ProviderConfigSnapshot {
    azureAd?: { tenantId?: string; clientId?: string; clientSecret?: string };
    google?: { clientId?: string; clientSecret?: string };
    generic?: {
        type?: 'oidc' | 'saml';
        oidc?: { issuer?: string; clientId?: string; clientSecret?: string };
        saml?: { entityId?: string; ssoUrl?: string; x509?: string };
    };
    ldap?: { url?: string; bindDn?: string; bindPassword?: string; searchBase?: string };
}

// Hoisted out of AuthSettingsPage (react-hooks/static-components) — components
// must not be declared during render, so state used to come from closures is
// now passed in as props instead.
function ProviderBadge({ capabilityKey, type, isEnabled, capabilities, testResults }: {
    capabilityKey: string;
    type: string;
    isEnabled: boolean;
    capabilities: AuthCapabilities;
    testResults: AuthTestResults;
}) {
    const { t } = useTranslation();
    if (!capabilities || !capabilities[capabilityKey]) return null;
    const cap = capabilities[capabilityKey];
    const result = testResults[type];

    if (result?.status === 'error' || result?.status === 'timeout') {
        return <Badge variant="destructive" className="ml-2">{t('authPage.badges.testFailed')}</Badge>;
    }
    // Show "Active" only if enabled in form AND configured
    if (isEnabled && cap.configured) {
        return <Badge className="ml-2 bg-green-500 hover:bg-green-600">{t('authPage.badges.active')}</Badge>;
    }
    if (cap.configured) {
        return <Badge className="ml-2 bg-blue-500 hover:bg-blue-600">{t('authPage.badges.configured')}</Badge>;
    }
    return <Badge variant="secondary" className="ml-2">{t('authPage.badges.available')}</Badge>;
}

function TestResultAlert({ type, testResults }: { type: string; testResults: AuthTestResults }) {
    const { t } = useTranslation();
    const result = testResults[type];
    if (!result || result.status === 'idle' || result.status === 'testing') return null;

    if (result.status === 'success') {
        return (
            <Alert className="bg-green-50 border-green-200 text-green-900 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300">
                <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" />
                <AlertTitle>{t('authPage.testResult.successTitle')}</AlertTitle>
                <AlertDescription>{result.message}</AlertDescription>
            </Alert>
        );
    }

    if (result.status === 'timeout') {
        return (
            <Alert className="bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300">
                <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <AlertTitle>{t('authPage.testResult.timeoutTitle')}</AlertTitle>
                <AlertDescription>{result.message || t('authPage.testResult.timeoutDescription')}</AlertDescription>
            </Alert>
        );
    }

    return (
        <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{t('authPage.testResult.failedTitle')}</AlertTitle>
            <AlertDescription>{result.message}</AlertDescription>
        </Alert>
    );
}

/** "Configured", "Incomplete" or "Disabled" on a provider tile. */
function ProviderStatus({ enabled, valid }: { enabled: boolean; valid: boolean }) {
    const { t } = useTranslation();
    const [tone, key] = !enabled
        ? ['bg-muted text-muted-foreground', 'off']
        : valid
            ? ['bg-emerald-500/10 text-emerald-700 dark:text-emerald-400', 'on']
            : ['bg-amber-500/10 text-amber-700 dark:text-amber-400', 'incomplete'];
    return <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium', tone)}>{t(`authPage.providerStatus.${key}`)}</span>;
}

export function AuthSettingsPage() {
    const { t } = useTranslation();

    const { settings, getSetting, getSettingAsBool, updateSettings, isLoading, loadFailed, reload, isUpdating, emailConfigStatus } = useSettings();
    const isInitialized = useRef(false);
    const [providerTab, setProviderTab] = useState('azure');
    const [activeTab, setActiveTab] = useState('auth');
    const [validatingProvider, setValidatingProvider] = useState<string | null>(null);
    const [capabilities, setCapabilities] = useState<AuthCapabilities>(null);
    const [isLoadingCaps, setIsLoadingCaps] = useState(true);
    const [capabilitiesError, setCapabilitiesError] = useState(false);

    const [testResults, setTestResults] = useState<AuthTestResults>({
        azure: { status: 'idle' },
        google: { status: 'idle' },
        oidc: { status: 'idle' },
        saml: { status: 'idle' },
        ldap: { status: 'idle' },
    });

    const refreshCapabilities = () => {
        settingsApi.getAuthCapabilities()
            .then(data => {
                setCapabilities(data);
                setCapabilitiesError(false);
            })
            .catch(err => {
                console.error("Failed to fetch auth capabilities", err);
                setCapabilitiesError(true);
            })
            .finally(() => setIsLoadingCaps(false));
    };

    useEffect(() => {
        refreshCapabilities();
    }, []);

    const isProviderDisabled = (key: string) => {
        if (capabilitiesError) return true;
        if (!capabilities) return true;
        return !capabilities[key]?.implemented;
    };

    const form = useForm({
        resolver: zodResolver(authSettingsSchema),
        defaultValues: {
            mfa: {
                required: false,
                methods: ['authenticator'],
            },
            passkeys: {
                enabled: false,
            },
            requirements: {
                admin: {
                    mfa: false,
                    passkeys: false,
                },
                user: {
                    mfa: false,
                    passkeys: false,
                },
            },
            session: {
                timeout: 30,
                secureActions: true,
            },
            azureAd: {
                enabled: false,
                tenantId: '',
                clientId: '',
                clientSecret: '',
            },
            google: {
                enabled: false,
                clientId: '',
                clientSecret: '',
                hostedDomain: '',
            },
            generic: {
                enabled: false,
                type: 'oidc' as 'oidc' | 'saml',
                oidc: {
                    issuer: '',
                    clientId: '',
                    clientSecret: '',
                    scopes: 'openid profile email',
                },
                saml: {
                    entityId: '',
                    ssoUrl: '',
                    x509: '',
                    metadataUrl: '',
                },
            },
            ldap: {
                enabled: false,
                url: '',
                bindDn: '',
                bindPassword: '',
                searchBase: '',
                searchFilter: '(mail={{usermail}})',
            },
        },
    });
    const authValues = useWatch({ control: form.control });

    // Reset status when form changes
    useEffect(() => {
        return form.subscribe({ formState: { values: true }, callback: ({ name }) => {
            if (name?.startsWith('azureAd')) setTestResults(prev => ({ ...prev, azure: { status: 'idle' } }));
            if (name?.startsWith('google')) setTestResults(prev => ({ ...prev, google: { status: 'idle' } }));
            if (name?.startsWith('generic')) setTestResults(prev => ({ ...prev, oidc: { status: 'idle' }, saml: { status: 'idle' } }));
            if (name?.startsWith('ldap')) setTestResults(prev => ({ ...prev, ldap: { status: 'idle' } }));
        }});
    }, [form]);

    // Load settings into form
    useEffect(() => {
        if (settings.length > 0 && !isInitialized.current) {
            isInitialized.current = true;
            form.reset({
                mfa: {
                    required: getSetting('auth.mfa.required') === 'true',
                    methods: (getSetting('auth.mfa.methods') || 'authenticator').split(',').filter(Boolean),
                },
                passkeys: {
                    enabled: getSetting('auth.passkeys.enabled') === 'true',
                },
                requirements: {
                    admin: {
                        mfa: getSetting('auth.requirements.admin.mfa') === 'true',
                        passkeys: getSetting('auth.requirements.admin.passkeys') === 'true',
                    },
                    user: {
                        mfa: getSetting('auth.requirements.user.mfa') === 'true',
                        passkeys: getSetting('auth.requirements.user.passkeys') === 'true',
                    },
                },
                session: {
                    timeout: parseInt(getSetting('auth.session.timeout') || '30'),
                    secureActions: getSetting('auth.session.secureActions') === 'true',
                },
                azureAd: {
                    enabled: getSettingAsBool('auth.azureAd.enabled'),
                    tenantId: getSetting('auth.azureAd.tenantId') || '',
                    clientId: getSetting('auth.azureAd.clientId') || '',
                    clientSecret: getSetting('auth.azureAd.clientSecret') || '',
                },
                google: {
                    enabled: getSettingAsBool('auth.google.enabled'),
                    clientId: getSetting('auth.google.clientId') || '',
                    clientSecret: getSetting('auth.google.clientSecret') || '',
                    hostedDomain: getSetting('auth.google.hostedDomain') || '',
                },
                generic: {
                    enabled: getSettingAsBool('auth.generic.enabled'),
                    type: (getSetting('auth.generic.type') as 'oidc' | 'saml') || 'oidc',
                    oidc: {
                        issuer: getSetting('auth.generic.oidc.issuer') || '',
                        clientId: getSetting('auth.generic.oidc.clientId') || '',
                        clientSecret: getSetting('auth.generic.oidc.clientSecret') || '',
                        scopes: getSetting('auth.generic.oidc.scopes') || 'openid profile email',
                        providerName: getSetting('auth.generic.oidc.providerName') || '',
                    },
                    saml: {
                        entityId: getSetting('auth.generic.saml.entityId') || '',
                        ssoUrl: getSetting('auth.generic.saml.ssoUrl') || '',
                        x509: getSetting('auth.generic.saml.x509') || '',
                        metadataUrl: getSetting('auth.generic.saml.metadataUrl') || '',
                    },
                },
                ldap: {
                    enabled: getSettingAsBool('auth.ldap.enabled'),
                    url: getSetting('auth.ldap.url') || '',
                    bindDn: getSetting('auth.ldap.bindDn') || '',
                    bindPassword: getSetting('auth.ldap.bindPassword') || '',
                    searchBase: getSetting('auth.ldap.searchBase') || '',
                    searchFilter: getSetting('auth.ldap.searchFilter') || '(mail={{usermail}})',
                },
            });
        }
    }, [settings.length, form, getSetting, getSettingAsBool]);

    const onSubmit = (data: z.infer<typeof authSettingsSchema>) => {
        // Validate Email OTP selection
        if (data.mfa?.methods?.includes('email')) {
            if (!emailConfigStatus?.enabled) {
                toast.error(t('authPage.cannotEnableEmailOtpTitle'), {
                    description: t('authPage.cannotEnableEmailOtpDisabled')
                });
                return;
            }
            if (!emailConfigStatus?.configValid) {
                toast.error(t('authPage.cannotEnableEmailOtpTitle'), {
                    description: t('authPage.cannotEnableEmailOtpNotConfigured')
                });
                return;
            }
        }

        // Capabilities Guards
        if (capabilitiesError) {
            toast.error(t('authPage.configurationErrorTitle'), { description: t('authPage.readOnlyCapabilitiesError') });
            return;
        }

        function getProviderDisplayName(key: string): string {
            const names: Record<string, string> = {
                azureAd: t('authPage.providerNames.azureAd'),
                google: t('authPage.providerNames.google'),
                generic: t('authPage.providerNames.generic'),
                ldap: t('authPage.providerNames.ldap'),
                oidc_generic: t('authPage.providerNames.oidcGeneric'),
            };
            return names[key] || key;
        }

        const checkProvider = (capKey: string, propKey: string, isEnabled: boolean) => {
            if (!isEnabled || !capabilities) return true;

            if (!capabilities[capKey]?.implemented) {
                toast.error(t('authPage.configurationErrorTitle'), {
                    description: t('authPage.notImplementedYet', { provider: getProviderDisplayName(propKey) })
                });
                return false;
            }

            // Check if the user has provided the required fields in the form they are currently submitting
            let isFormFilled = false;
            if (propKey === 'azureAd') {
                isFormFilled = !!(data.azureAd?.tenantId && data.azureAd?.clientId && data.azureAd?.clientSecret);
            } else if (propKey === 'google') {
                isFormFilled = !!(data.google?.clientId && data.google?.clientSecret);
            } else if (capKey === 'saml') {
                isFormFilled = !!(data.generic?.saml?.entityId && data.generic?.saml?.ssoUrl && data.generic?.saml?.x509);
            } else if (capKey === 'oidc_generic') {
                isFormFilled = !!(data.generic?.oidc?.issuer && data.generic?.oidc?.clientId && data.generic?.oidc?.clientSecret);
            } else if (propKey === 'ldap') {
                isFormFilled = !!(data.ldap?.url && data.ldap?.bindDn && data.ldap?.bindPassword && data.ldap?.searchBase);
            }

            if (!isFormFilled && !capabilities[capKey]?.configured) {
                toast.error(t('authPage.configurationErrorTitle'), {
                    description: t('authPage.configureRequiredFieldsFirst', { provider: getProviderDisplayName(propKey) })
                });
                return false;
            }
            return true;
        };

        if (!checkProvider('azure_ad', 'azureAd', data.azureAd.enabled)) return;
        if (!checkProvider('google_workspace', 'google', data.google.enabled)) return;
        if (!checkProvider('saml', 'generic', data.generic.enabled && data.generic.type === 'saml')) return;
        if (!checkProvider('oidc_generic', 'oidc_generic', data.generic.enabled && data.generic.type === 'oidc')) return;
        if (!checkProvider('ldap', 'ldap', data.ldap.enabled)) return;


        const payload: Record<string, string | boolean | undefined> = {
            // MFA & Security
            'auth.mfa.required': String(data.mfa?.required ?? false),
            'auth.mfa.methods': (data.mfa?.methods ?? []).join(','),
            'auth.passkeys.enabled': String(data.passkeys?.enabled ?? false),
            'auth.session.timeout': String(data.session?.timeout ?? 30),
            'auth.session.secureActions': String(data.session?.secureActions ?? true),

            // Access Requirements
            'auth.requirements.admin.mfa': String(data.requirements?.admin?.mfa || false),
            'auth.requirements.admin.passkeys': String(data.requirements?.admin?.passkeys || false),
            'auth.requirements.user.mfa': String(data.requirements?.user?.mfa || false),
            'auth.requirements.user.passkeys': String(data.requirements?.user?.passkeys || false),

            // Azure AD
            'auth.azureAd.enabled': String(data.azureAd.enabled),
        };

        if (data.azureAd.enabled) {
            payload['auth.azureAd.tenantId'] = data.azureAd.tenantId;
            payload['auth.azureAd.clientId'] = data.azureAd.clientId;
            payload['auth.azureAd.clientSecret'] = data.azureAd.clientSecret;
        }

        // Google
        payload['auth.google.enabled'] = String(data.google.enabled);
        if (data.google.enabled) {
            payload['auth.google.clientId'] = data.google.clientId;
            payload['auth.google.clientSecret'] = data.google.clientSecret;
            payload['auth.google.hostedDomain'] = data.google.hostedDomain;
        }

        // Generic
        payload['auth.generic.enabled'] = String(data.generic.enabled);
        if (data.generic.enabled) {
            payload['auth.generic.type'] = data.generic.type;
            if (data.generic.type === 'oidc') {
                payload['auth.generic.oidc.issuer'] = data.generic.oidc.issuer;
                payload['auth.generic.oidc.clientId'] = data.generic.oidc.clientId;
                payload['auth.generic.oidc.clientSecret'] = data.generic.oidc.clientSecret;
                payload['auth.generic.oidc.scopes'] = data.generic.oidc.scopes;
                payload['auth.generic.oidc.providerName'] = data.generic.oidc.providerName || '';
            } else {
                payload['auth.generic.saml.entityId'] = data.generic.saml.entityId;
                payload['auth.generic.saml.ssoUrl'] = data.generic.saml.ssoUrl;
                payload['auth.generic.saml.x509'] = data.generic.saml.x509;
                payload['auth.generic.saml.metadataUrl'] = data.generic.saml.metadataUrl;
            }
        }

        // LDAP
        payload['auth.ldap.enabled'] = String(data.ldap.enabled);
        if (data.ldap.enabled) {
            payload['auth.ldap.url'] = data.ldap.url;
            payload['auth.ldap.bindDn'] = data.ldap.bindDn;
            payload['auth.ldap.bindPassword'] = data.ldap.bindPassword;
            payload['auth.ldap.searchBase'] = data.ldap.searchBase;
            payload['auth.ldap.searchFilter'] = data.ldap.searchFilter;
        }

        updateSettings(payload as Record<string, string>);

        // Reset dirty state via setting default values to current values? 
        // Or assume react-hook-form does it if we passed data to defaultValues.
        // Actually updateSettings is async (optimistic with react-query usually), so we might not be able to reset immediately.
        // But for UX, we show toast.
        toast.success(t('authPage.settingsUpdated'));
    };

    if (loadFailed) return <LoadError onRetry={reload} />;

    if (isLoading || isLoadingCaps) {
        return (
            <div className="flex items-center justify-center h-64">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    // Determine MFA Policy based on state
    const mfaMethods = authValues.mfa?.methods || [];
    const mfaRequired = authValues.mfa?.required;
    const mfaPolicy = (mfaMethods.length === 0) ? 'disabled' : (mfaRequired ? 'required' : 'optional');

    const handleMfaPolicyChange = (val: string) => {
        if (val === 'disabled') {
            form.setValue('mfa.required', false);
            form.setValue('mfa.methods', []);
        } else if (val === 'optional') {
            form.setValue('mfa.required', false);
            if ((form.getValues('mfa.methods') || []).length === 0) form.setValue('mfa.methods', ['authenticator']);
        } else if (val === 'required') {
            form.setValue('mfa.required', true);
            if ((form.getValues('mfa.methods') || []).length === 0) form.setValue('mfa.methods', ['authenticator']);
        }
    };

    // Validation Logic
    const validateProviderConfig = (type: string, data: ProviderConfigSnapshot) => {
        const missing: string[] = [];
        let isValid = true;

        if (type === 'azure') {
            if (!data.azureAd?.tenantId) missing.push(t('authSettings.tenantId'));
            if (!data.azureAd?.clientId) missing.push(t('authSettings.clientId'));
            if (!data.azureAd?.clientSecret) missing.push(t('authSettings.clientSecret'));
        } else if (type === 'google') {
            if (!data.google?.clientId) missing.push(t('authSettings.clientId'));
            if (!data.google?.clientSecret) missing.push(t('authSettings.clientSecret'));
        } else if (type === 'oidc') {
            if (data.generic?.type === 'oidc') {
                if (!data.generic?.oidc?.issuer) missing.push(t('authPage.issuerUrl'));
                if (!data.generic?.oidc?.clientId) missing.push(t('authSettings.clientId'));
                if (!data.generic?.oidc?.clientSecret) missing.push(t('authSettings.clientSecret'));
            } else { // SAML
                if (!data.generic?.saml?.entityId) missing.push(t('authPage.entityIdIssuer'));
                if (!data.generic?.saml?.ssoUrl) missing.push(t('authPage.ssoUrl'));
                if (!data.generic?.saml?.x509) missing.push(t('authPage.x509Certificate'));
            }
        } else if (type === 'ldap') {
            if (!data.ldap?.url) missing.push(t('authSettings.ldapUrl'));
            if (!data.ldap?.bindDn) missing.push(t('authSettings.bindDn'));
            if (!data.ldap?.bindPassword) missing.push(t('authSettings.bindPassword'));
            if (!data.ldap?.searchBase) missing.push(t('authSettings.searchBase'));
        }

        if (missing.length > 0) isValid = false;
        return { isValid, missing };
    };

    const handleTestConnection = async (type: string) => {
        const resultType = type === 'oidc' && form.getValues('generic.type') === 'saml' ? 'saml' : type;
        setValidatingProvider(type);
        setTestResults(prev => ({ ...prev, [resultType]: { status: 'testing' } }));

        const data = form.getValues();
        const validation = validateProviderConfig(type, data);

        if (!validation.isValid) {
            setTestResults(prev => ({
                ...prev,
                [resultType]: { status: 'error', message: t('authPage.missingConfiguration', { fields: validation.missing.join(', ') }) }
            }));
            setValidatingProvider(null);
            return;
        }

        try {
            let res: { success: boolean, message: string } | undefined;
            if (type === 'ldap' && data.ldap) {
                res = await settingsApi.testLdapConnection({
                    url: data.ldap.url as string,
                    bindDn: data.ldap.bindDn,
                    bindPassword: data.ldap.bindPassword,
                    searchBase: data.ldap.searchBase as string,
                    searchFilter: data.ldap.searchFilter,
                });
            } else if (type === 'azure' && data.azureAd) {
                res = await settingsApi.testAzureAd({
                    tenantId: data.azureAd.tenantId || '',
                    clientId: data.azureAd.clientId || '',
                    clientSecret: data.azureAd.clientSecret || '',
                });
            } else if (type === 'google' && data.google) {
                res = await settingsApi.testGoogleOAuth({
                    clientId: data.google.clientId || '',
                    clientSecret: data.google.clientSecret || '',
                    hostedDomain: data.google.hostedDomain,
                });
            } else if (type === 'oidc') {
                if (data.generic.type === 'saml' && data.generic.saml) {
                    res = await settingsApi.testSaml({
                        entityId: data.generic.saml.entityId || '',
                        ssoUrl: data.generic.saml.ssoUrl || '',
                        x509: data.generic.saml.x509 || '',
                        metadataUrl: data.generic.saml.metadataUrl,
                    });
                } else if (data.generic.type === 'oidc') {
                    res = await settingsApi.testOidcGeneric({
                        issuer: data.generic.oidc.issuer || '',
                        clientId: data.generic.oidc.clientId || '',
                        clientSecret: data.generic.oidc.clientSecret || '',
                        scopes: data.generic.oidc.scopes || 'openid email profile',
                    });
                }
            }

            if (res?.success) {
                setTestResults(prev => ({ ...prev, [resultType]: { status: 'success', message: t('authPage.configurationValid') } }));
            } else {
                const isTimeout = res?.message?.toLowerCase().includes('timeout');
                setTestResults(prev => ({
                    ...prev,
                    [resultType]: { status: isTimeout ? 'timeout' : 'error', message: res?.message || t('authPage.unknownError') }
                }));
            }
        } catch (err: unknown) {
            let errorMessage = t('authPage.unknownError');
            if (err instanceof Error) {
                errorMessage = err.message;
            } else if (typeof err === 'object' && err !== null && 'response' in err) {
                errorMessage = (err as { response?: { data?: { message?: string } } }).response?.data?.message || t('authPage.unknownError');
            }
            const isTimeout = errorMessage.toLowerCase().includes('timeout');
            setTestResults(prev => ({
                ...prev,
                [resultType]: { status: isTimeout ? 'timeout' : 'error', message: errorMessage }
            }));
        } finally {
            refreshCapabilities();
            setValidatingProvider(null);
        }
    };

    // Current config checks
    const azureValidation = validateProviderConfig('azure', authValues);
    const googleValidation = validateProviderConfig('google', authValues);
    const oidcValidation = validateProviderConfig('oidc', authValues);
    const ldapValidation = validateProviderConfig('ldap', authValues);

    // Is form dirty?
    const isDirty = form.formState.isDirty;

    return (
        <div className="space-y-6 max-w-6xl">
            <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit, (errors) => {
                    const failingKeys = Object.keys(errors).join(', ');
                    console.error("Form validation errors:", errors);
                    toast.error(t('authPage.validationFailedTitle'), {
                        description: t('authPage.validationFailedDescription', { fields: failingKeys })
                    });
                })} className="space-y-6">
                    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
                        <div className="flex items-center justify-between">
                            <TabsList>
                                <TabsTrigger value="auth" className="gap-2"><Shield className="h-4 w-4" /> {t('authPage.tabs.providers')}</TabsTrigger>
                                <TabsTrigger value="mfa" className="gap-2"><Smartphone className="h-4 w-4" /> {t('authPage.tabs.mfa')}</TabsTrigger>
                                <TabsTrigger value="passkeys" className="gap-2"><Key className="h-4 w-4" /> {t('authPage.tabs.passkeys')}</TabsTrigger>
                                <TabsTrigger value="requirements" className="gap-2"><Lock className="h-4 w-4" /> {t('authPage.tabs.requirements')}</TabsTrigger>
                                <TabsTrigger value="sessions" className="gap-2"><Clock className="h-4 w-4" /> {t('authPage.tabs.sessions')}</TabsTrigger>
                            </TabsList>
                            <Button type="submit" disabled={isUpdating || !isDirty || capabilitiesError || isLoadingCaps}>
                                {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {t('common.save')}
                            </Button>
                        </div>

                        {/* AUTHENTICATION PROVIDERS */}
                        <TabsContent value="auth" className="space-y-6">

                            <Alert>
                                <Info className="h-4 w-4 text-blue-500" />
                                <AlertTitle>{t('authPage.informationTitle')}</AlertTitle>
                                <AlertDescription>
                                    {t('authPage.informationDescription')}
                                </AlertDescription>
                            </Alert>

                            {capabilitiesError && (
                                <Alert variant="destructive" className="bg-red-50 text-red-900 border-red-200 dark:bg-red-950/30 dark:text-red-200 dark:border-red-900">
                                    <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                                    <AlertTitle>{t('authPage.connectionErrorTitle')}</AlertTitle>
                                    <AlertDescription>
                                        {t('authPage.connectionErrorDescription')}
                                    </AlertDescription>
                                </Alert>
                            )}

                            <TooltipProvider>
                                <Tabs value={providerTab} onValueChange={setProviderTab} className="w-full">
                                    <TabsList className="grid h-auto w-full grid-cols-2 gap-2 bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-auto lg:grid-cols-4">
                                        <TabsTrigger
                                            value="azure"
                                            title={t('authPage.tooltips.azure')}
                                            className="group h-auto flex-col items-start gap-2 rounded-xl border bg-card p-3 text-left shadow-none transition-all hover:border-primary/40 data-[state=inactive]:border-border dark:data-[state=inactive]:border-border data-[state=active]:border-primary dark:data-[state=active]:border-primary data-[state=active]:bg-primary/5 data-[state=active]:shadow-none"
                                        >
                                            <span className="flex w-full items-center justify-between gap-2">
                                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 text-sky-700 dark:text-sky-400">
                                                    <Building2 className="h-4 w-4" />
                                                </span>
                                                <ProviderStatus enabled={!!authValues.azureAd?.enabled} valid={azureValidation.isValid} />
                                            </span>
                                            <span className="text-sm font-semibold text-foreground">Azure AD</span>
                                        </TabsTrigger>
                                        <TabsTrigger
                                            value="google"
                                            title={t('authPage.tooltips.google')}
                                            className="group h-auto flex-col items-start gap-2 rounded-xl border bg-card p-3 text-left shadow-none transition-all hover:border-primary/40 data-[state=inactive]:border-border dark:data-[state=inactive]:border-border data-[state=active]:border-primary dark:data-[state=active]:border-primary data-[state=active]:bg-primary/5 data-[state=active]:shadow-none"
                                        >
                                            <span className="flex w-full items-center justify-between gap-2">
                                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-400">
                                                    <Globe className="h-4 w-4" />
                                                </span>
                                                <ProviderStatus enabled={!!authValues.google?.enabled} valid={googleValidation.isValid} />
                                            </span>
                                            <span className="text-sm font-semibold text-foreground">Google Workspace</span>
                                        </TabsTrigger>
                                        <TabsTrigger
                                            value="oidc"
                                            title={t('authPage.tooltips.oidc')}
                                            className="group h-auto flex-col items-start gap-2 rounded-xl border bg-card p-3 text-left shadow-none transition-all hover:border-primary/40 data-[state=inactive]:border-border dark:data-[state=inactive]:border-border data-[state=active]:border-primary dark:data-[state=active]:border-primary data-[state=active]:bg-primary/5 data-[state=active]:shadow-none"
                                        >
                                            <span className="flex w-full items-center justify-between gap-2">
                                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/10 text-violet-700 dark:text-violet-400">
                                                    <KeySquare className="h-4 w-4" />
                                                </span>
                                                <ProviderStatus enabled={!!authValues.generic?.enabled} valid={oidcValidation.isValid} />
                                            </span>
                                            <span className="text-sm font-semibold text-foreground">OIDC / SAML</span>
                                        </TabsTrigger>
                                        <TabsTrigger
                                            value="ldap"
                                            title={t('authPage.tooltips.ldap')}
                                            className="group h-auto flex-col items-start gap-2 rounded-xl border bg-card p-3 text-left shadow-none transition-all hover:border-primary/40 data-[state=inactive]:border-border dark:data-[state=inactive]:border-border data-[state=active]:border-primary dark:data-[state=active]:border-primary data-[state=active]:bg-primary/5 data-[state=active]:shadow-none"
                                        >
                                            <span className="flex w-full items-center justify-between gap-2">
                                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400">
                                                    <Network className="h-4 w-4" />
                                                </span>
                                                <ProviderStatus enabled={!!authValues.ldap?.enabled} valid={ldapValidation.isValid} />
                                            </span>
                                            <span className="text-sm font-semibold text-foreground">LDAP</span>
                                        </TabsTrigger>
                                    </TabsList>

                                    {/* Azure AD */}
                                    <TabsContent value="azure" className="mt-6">
                                        <Card>
                                            <CardHeader>
                                                <div className="flex items-start justify-between">
                                                    <div className="space-y-1">
                                                        <CardTitle className="flex items-center gap-2">
                                                            {t('authPage.providers.azure.title')}
                                                            <ProviderBadge capabilityKey="azure_ad" type="azure" isEnabled={Boolean(authValues.azureAd?.enabled)} capabilities={capabilities} testResults={testResults} />
                                                            {authValues.azureAd?.enabled && !azureValidation.isValid && (
                                                                <Badge variant="outline" className="ml-2 border-amber-500 text-amber-500">{t('authPage.incompleteConfiguration')}</Badge>
                                                            )}
                                                        </CardTitle>
                                                        <CardDescription>{t('authPage.providers.azure.description')}</CardDescription>
                                                    </div>
                                                    <FormField
                                                        control={form.control}
                                                        name="azureAd.enabled"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormControl>
                                                                    <Switch checked={field.value} onCheckedChange={field.onChange} disabled={isProviderDisabled('azure_ad')} />
                                                                </FormControl>
                                                            </FormItem>
                                                        )}
                                                    />
                                                </div>
                                            </CardHeader>
                                            {authValues.azureAd?.enabled && (
                                                <CardContent className="space-y-6">
                                                    {!azureValidation.isValid && (
                                                        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-400">
                                                            {t('authPage.providers.azure.requiredFields')}
                                                        </div>
                                                    )}
                                                    <div className="space-y-4">
                                                        <FormField
                                                            control={form.control}
                                                            name="azureAd.tenantId"
                                                            render={({ field }) => (
                                                                <FormItem>
                                                                    <FormLabel>{t('authSettings.tenantId')} <span className="text-destructive">*</span></FormLabel>
                                                                    <FormControl><Input placeholder="00000000-0000-0000-0000-000000000000" {...field} /></FormControl>
                                                                </FormItem>
                                                            )}
                                                        />
                                                        <div className="grid md:grid-cols-2 gap-4">
                                                            <FormField
                                                                control={form.control}
                                                                name="azureAd.clientId"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authSettings.clientId')} <span className="text-destructive">*</span></FormLabel>
                                                                        <FormControl><Input {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                            <FormField
                                                                control={form.control}
                                                                name="azureAd.clientSecret"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authSettings.clientSecret')} <span className="text-destructive">*</span></FormLabel>
                                                                        <FormControl><Input type="password" placeholder="••••••••" {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                        </div>
                                                    </div>
                                                    <TestResultAlert type="azure" testResults={testResults} />
                                                    <div className="flex justify-end pt-2">
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="sm"
                                                            onClick={() => handleTestConnection('azure')}
                                                            disabled={validatingProvider === 'azure' || !azureValidation.isValid}
                                                        >
                                                            {validatingProvider === 'azure' ? (
                                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                            ) : (
                                                                <CheckCircle2 className="mr-2 h-4 w-4" />
                                                            )}
                                                            {t('authPage.testConfiguration')}
                                                        </Button>
                                                    </div>
                                                </CardContent>
                                            )}
                                        </Card>
                                    </TabsContent>

                                    {/* Google */}
                                    <TabsContent value="google">
                                        <Card>
                                            <CardHeader>
                                                <div className="flex items-start justify-between">
                                                    <div className="space-y-1">
                                                        <CardTitle className="flex items-center gap-2">
                                                            {t('authPage.providers.google.title')}
                                                            <ProviderBadge capabilityKey="google_workspace" type="google" isEnabled={Boolean(authValues.google?.enabled)} capabilities={capabilities} testResults={testResults} />
                                                            {authValues.google?.enabled && !googleValidation.isValid && (
                                                                <Badge variant="outline" className="ml-2 border-amber-500 text-amber-500">{t('authPage.incompleteConfiguration')}</Badge>
                                                            )}
                                                        </CardTitle>
                                                        <CardDescription>{t('authPage.providers.google.description')}</CardDescription>
                                                    </div>
                                                    <FormField
                                                        control={form.control}
                                                        name="google.enabled"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} disabled={isProviderDisabled('google_workspace')} /></FormControl>
                                                            </FormItem>
                                                        )}
                                                    />
                                                </div>
                                            </CardHeader>
                                            {authValues.google?.enabled && (
                                                <CardContent className="space-y-6">
                                                    {!googleValidation.isValid && (
                                                        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-400">
                                                            {t('authPage.providers.google.requiredFields')}
                                                        </div>
                                                    )}
                                                    <div className="grid md:grid-cols-2 gap-4">
                                                        <FormField
                                                            control={form.control}
                                                            name="google.clientId"
                                                            render={({ field }) => (
                                                                <FormItem>
                                                                    <FormLabel>{t('authSettings.clientId')} <span className="text-destructive">*</span></FormLabel>
                                                                    <FormControl><Input {...field} /></FormControl>
                                                                </FormItem>
                                                            )}
                                                        />
                                                        <FormField
                                                            control={form.control}
                                                            name="google.clientSecret"
                                                            render={({ field }) => (
                                                                <FormItem>
                                                                    <FormLabel>{t('authSettings.clientSecret')} <span className="text-destructive">*</span></FormLabel>
                                                                    <FormControl><Input type="password" placeholder="••••••••" {...field} /></FormControl>
                                                                </FormItem>
                                                            )}
                                                        />
                                                    </div>
                                                    <FormField
                                                        control={form.control}
                                                        name="google.hostedDomain"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormLabel>{t('authPage.hostedDomainOptional')}</FormLabel>
                                                                <FormControl><Input placeholder="example.com" {...field} /></FormControl>
                                                                <FormDescription>{t('authPage.hostedDomainDescription')}</FormDescription>
                                                            </FormItem>
                                                        )}
                                                    />
                                                    <TestResultAlert type="google" testResults={testResults} />
                                                    <div className="flex justify-end pt-2">
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="sm"
                                                            onClick={() => handleTestConnection('google')}
                                                            disabled={validatingProvider === 'google' || !googleValidation.isValid}
                                                        >
                                                            {validatingProvider === 'google' ? (
                                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                            ) : (
                                                                <CheckCircle2 className="mr-2 h-4 w-4" />
                                                            )}
                                                            {t('authPage.testConfiguration')}
                                                        </Button>
                                                    </div>
                                                </CardContent>
                                            )}
                                        </Card>
                                    </TabsContent>

                                    {/* OIDC/SAML */}
                                    <TabsContent value="oidc">
                                        <Card>
                                            <CardHeader>
                                                <div className="flex items-start justify-between">
                                                    <div className="space-y-1">
                                                        <CardTitle className="flex items-center gap-2">
                                                            {t('authPage.providers.generic.title')}
                                                            <ProviderBadge capabilityKey={authValues.generic?.type === 'saml' ? 'saml' : 'oidc_generic'} type={authValues.generic?.type === 'saml' ? 'saml' : 'oidc'} isEnabled={Boolean(authValues.generic?.enabled)} capabilities={capabilities} testResults={testResults} />
                                                            {authValues.generic?.enabled && !oidcValidation.isValid && (
                                                                <Badge variant="outline" className="ml-2 border-amber-500 text-amber-500">{t('authPage.incompleteConfiguration')}</Badge>
                                                            )}
                                                        </CardTitle>
                                                        <CardDescription>{t('authPage.providers.generic.description')}</CardDescription>
                                                    </div>
                                                    <FormField
                                                        control={form.control}
                                                        name="generic.enabled"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} disabled={isProviderDisabled(authValues.generic?.type === 'saml' ? 'saml' : 'oidc_generic')} /></FormControl>
                                                            </FormItem>
                                                        )}
                                                    />
                                                </div>
                                            </CardHeader>
                                            {authValues.generic?.enabled && (
                                                <CardContent className="space-y-6">
                                                    {!oidcValidation.isValid && (
                                                        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-400">
                                                            {t('authPage.providers.generic.requiredFields', { protocol: authValues.generic?.type === 'oidc' ? 'OIDC' : 'SAML' })}
                                                        </div>
                                                    )}
                                                    <FormField
                                                        control={form.control}
                                                        name="generic.type"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormLabel>{t('authPage.protocolType')}</FormLabel>
                                                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                                                    <FormControl><SelectTrigger><SelectValue placeholder={t('authPage.selectProtocol')} /></SelectTrigger></FormControl>
                                                                    <SelectContent>
                                                                        <SelectItem value="oidc">{t('authPage.protocols.oidc')}</SelectItem>
                                                                        <SelectItem value="saml">{t('authPage.protocols.saml')}</SelectItem>
                                                                    </SelectContent>
                                                                </Select>
                                                            </FormItem>
                                                        )}
                                                    />
                                                    {authValues.generic?.type === 'oidc' ? (
                                                        <div className="space-y-4 border-l-2 border-primary/20 pl-4">
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.oidc.issuer"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.issuerUrl')} <span className="text-destructive">*</span></FormLabel>
                                                                        <FormControl><Input placeholder="https://auth.example.com" {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                            <div className="grid md:grid-cols-2 gap-4">
                                                                <FormField
                                                                    control={form.control}
                                                                    name="generic.oidc.clientId"
                                                                    render={({ field }) => (
                                                                        <FormItem>
                                                                            <FormLabel>{t('authSettings.clientId')} <span className="text-destructive">*</span></FormLabel>
                                                                            <FormControl><Input {...field} /></FormControl>
                                                                        </FormItem>
                                                                    )}
                                                                />
                                                                <FormField
                                                                    control={form.control}
                                                                    name="generic.oidc.clientSecret"
                                                                    render={({ field }) => (
                                                                        <FormItem>
                                                                            <FormLabel>{t('authSettings.clientSecret')} <span className="text-destructive">*</span></FormLabel>
                                                                            <FormControl><Input type="password" placeholder="••••••••" {...field} /></FormControl>
                                                                        </FormItem>
                                                                    )}
                                                                />
                                                            </div>
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.oidc.scopes"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.scopes')}</FormLabel>
                                                                        <FormControl><Input {...field} /></FormControl>
                                                                        <FormDescription>{t('authPage.scopesDescription')}</FormDescription>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.oidc.providerName"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.providerName')}</FormLabel>
                                                                        <FormControl><Input placeholder="e.g. Keycloak, Okta..." {...field} /></FormControl>
                                                                        <FormDescription>{t('authPage.providerNameDescription')}</FormDescription>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                        </div>
                                                    ) : (
                                                        <div className="space-y-4 border-l-2 border-primary/20 pl-4">
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.saml.entityId"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.entityIdIssuer')} <span className="text-destructive">*</span></FormLabel>
                                                                        <FormControl><Input {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.saml.ssoUrl"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.ssoUrl')} <span className="text-destructive">*</span></FormLabel>
                                                                        <FormControl><Input placeholder="https://idp.example.com/sso" {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.saml.x509"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.x509Certificate')} <span className="text-destructive">*</span></FormLabel>
                                                                        <FormControl><Textarea className="font-mono text-xs" placeholder="-----BEGIN CERTIFICATE-----..." rows={5} {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                            <FormField
                                                                control={form.control}
                                                                name="generic.saml.metadataUrl"
                                                                render={({ field }) => (
                                                                    <FormItem>
                                                                        <FormLabel>{t('authPage.metadataUrl')}</FormLabel>
                                                                        <FormControl><Input placeholder="https://idp.example.com/metadata.xml" {...field} /></FormControl>
                                                                    </FormItem>
                                                                )}
                                                            />
                                                        </div>
                                                    )}
                                                    <TestResultAlert type={authValues.generic?.type === 'saml' ? 'saml' : 'oidc'} testResults={testResults} />
                                                    <div className="flex justify-end pt-2">
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="sm"
                                                            onClick={() => handleTestConnection('oidc')}
                                                            disabled={validatingProvider === 'oidc' || !oidcValidation.isValid}
                                                        >
                                                            {validatingProvider === 'oidc' ? (
                                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                            ) : (
                                                                <CheckCircle2 className="mr-2 h-4 w-4" />
                                                            )}
                                                            {t('authPage.testConfiguration')}
                                                        </Button>
                                                    </div>
                                                </CardContent>
                                            )}
                                        </Card>
                                    </TabsContent>

                                    {/* LDAP */}
                                    <TabsContent value="ldap">
                                        <Card>
                                            <CardHeader>
                                                <div className="flex items-start justify-between">
                                                    <div className="space-y-1">
                                                        <CardTitle className="flex items-center gap-2">
                                                            {t('authPage.providers.ldap.title')}
                                                            <ProviderBadge capabilityKey="ldap" type="ldap" isEnabled={Boolean(authValues.ldap?.enabled)} capabilities={capabilities} testResults={testResults} />
                                                            {authValues.ldap?.enabled && !ldapValidation.isValid && (
                                                                <Badge variant="outline" className="ml-2 border-amber-500 text-amber-500">{t('authPage.incompleteConfiguration')}</Badge>
                                                            )}
                                                        </CardTitle>
                                                        <CardDescription>{t('authPage.providers.ldap.description')}</CardDescription>
                                                    </div>
                                                    <FormField
                                                        control={form.control}
                                                        name="ldap.enabled"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} disabled={isProviderDisabled('ldap')} /></FormControl>
                                                            </FormItem>
                                                        )}
                                                    />
                                                </div>
                                            </CardHeader>
                                            {authValues.ldap?.enabled && (
                                                <CardContent className="space-y-6">
                                                    {!ldapValidation.isValid && (
                                                        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-400">
                                                            {t('authPage.providers.ldap.requiredFields')}
                                                        </div>
                                                    )}
                                                    <FormField
                                                        control={form.control}
                                                        name="ldap.url"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormLabel>{t('authSettings.ldapUrl')} <span className="text-destructive">*</span></FormLabel>
                                                                <FormControl><Input placeholder="ldaps://ldap.example.com:636" {...field} /></FormControl>
                                                            </FormItem>
                                                        )}
                                                    />
                                                    <div className="grid md:grid-cols-2 gap-4">
                                                        <FormField
                                                            control={form.control}
                                                            name="ldap.bindDn"
                                                            render={({ field }) => (
                                                                <FormItem>
                                                                    <FormLabel>{t('authSettings.bindDn')} <span className="text-destructive">*</span></FormLabel>
                                                                    <FormControl><Input placeholder="cn=admin,dc=example,dc=com" {...field} /></FormControl>
                                                                </FormItem>
                                                            )}
                                                        />
                                                        <FormField
                                                            control={form.control}
                                                            name="ldap.bindPassword"
                                                            render={({ field }) => (
                                                                <FormItem>
                                                                    <FormLabel>{t('authSettings.bindPassword')} <span className="text-destructive">*</span></FormLabel>
                                                                    <FormControl><Input type="password" placeholder="••••••••" {...field} /></FormControl>
                                                                </FormItem>
                                                            )}
                                                        />
                                                    </div>
                                                    <FormField
                                                        control={form.control}
                                                        name="ldap.searchBase"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormLabel>{t('authSettings.searchBase')} <span className="text-destructive">*</span></FormLabel>
                                                                <FormControl><Input placeholder="ou=users,dc=example,dc=com" {...field} /></FormControl>
                                                            </FormItem>
                                                        )}
                                                    />
                                                    <FormField
                                                        control={form.control}
                                                        name="ldap.searchFilter"
                                                        render={({ field }) => (
                                                            <FormItem>
                                                                <FormLabel>{t('authSettings.searchFilter')}</FormLabel>
                                                                <FormControl><Input placeholder="(mail={{usermail}})" {...field} /></FormControl>
                                                                <FormDescription>{t('authPage.usermailPlaceholderHint')} <code>{'{{usermail}}'}</code></FormDescription>
                                                            </FormItem>
                                                        )}
                                                    />
                                                    <TestResultAlert type="ldap" testResults={testResults} />
                                                    <div className="flex justify-end pt-2">
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="sm"
                                                            onClick={() => handleTestConnection('ldap')}
                                                            disabled={validatingProvider === 'ldap' || !ldapValidation.isValid}
                                                        >
                                                            {validatingProvider === 'ldap' ? (
                                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                            ) : (
                                                                <CheckCircle2 className="mr-2 h-4 w-4" />
                                                            )}
                                                            {t('authPage.testConfiguration')}
                                                        </Button>
                                                    </div>
                                                </CardContent>
                                            )}
                                        </Card>
                                    </TabsContent>

                                </Tabs>
                            </TooltipProvider>
                        </TabsContent>

                        {/* MFA TAB */}
                        <TabsContent value="mfa" className="space-y-6">
                            <Card>
                                <CardHeader>
                                    <CardTitle>{t('authPage.mfaPolicyTitle')}</CardTitle>
                                    <CardDescription>{t('authPage.mfaPolicyDescription')}</CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <RadioGroup value={mfaPolicy} onValueChange={handleMfaPolicyChange} className="space-y-4">
                                        <div className="flex items-start space-x-3">
                                            <RadioGroupItem value="disabled" id="mfa-disabled" className="mt-1" />
                                            <div className="grid gap-0.5">
                                                <Label htmlFor="mfa-disabled" className="font-medium text-base">{t('authPage.mfaOptions.disabled.title')}</Label>
                                                <p className="text-sm text-muted-foreground">{t('authPage.mfaOptions.disabled.description')}</p>
                                            </div>
                                        </div>
                                        <div className="flex items-start space-x-3">
                                            <RadioGroupItem value="optional" id="mfa-optional" className="mt-1" />
                                            <div className="grid gap-0.5">
                                                <Label htmlFor="mfa-optional" className="font-medium text-base">{t('authPage.mfaOptions.optional.title')}</Label>
                                                <p className="text-sm text-muted-foreground">{t('authPage.mfaOptions.optional.description')}</p>
                                            </div>
                                        </div>
                                        <div className="flex items-start space-x-3">
                                            <RadioGroupItem value="required" id="mfa-required" className="mt-1" />
                                            <div className="grid gap-0.5">
                                                <Label htmlFor="mfa-required" className="font-medium text-base">{t('authPage.mfaOptions.required.title')}</Label>
                                                <p className="text-sm text-muted-foreground">{t('authPage.mfaOptions.required.description')}</p>
                                            </div>
                                        </div>
                                    </RadioGroup>
                                </CardContent>
                            </Card>

                            <div className="space-y-4">
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('authPage.allowedMethods')}</h3>
                                <div className="grid md:grid-cols-2 gap-4">
                                    <Card className={cn(
                                        "relative cursor-pointer transition-all border-2",
                                        mfaPolicy === 'disabled' ? "opacity-50 grayscale" : "hover:border-primary/50",
                                        authValues.mfa?.methods?.includes('authenticator') ? "border-primary bg-primary/5" : "border-transparent"
                                    )}>
                                        <div className="absolute top-2 right-2">
                                            <Checkbox
                                                checked={authValues.mfa?.methods?.includes('authenticator')}
                                                disabled={mfaPolicy === 'disabled'}
                                                onCheckedChange={(checked) => {
                                                    const current = form.getValues('mfa.methods') || [];
                                                    if (checked) {
                                                        form.setValue('mfa.methods', [...current, 'authenticator']);
                                                    } else {
                                                        form.setValue('mfa.methods', current.filter(m => m !== 'authenticator'));
                                                    }
                                                }}
                                            />
                                        </div>
                                        <CardHeader>
                                            <Smartphone className="h-8 w-8 mb-2 text-primary" />
                                            <CardTitle className="text-base">{t('authPage.authenticatorApp')}</CardTitle>
                                            <CardDescription>{t('authPage.authenticatorAppDescription')}</CardDescription>
                                        </CardHeader>
                                        <CardContent>
                                            <Badge variant="secondary" className="bg-primary/20 text-primary">{t('authPage.recommended')}</Badge>
                                        </CardContent>
                                    </Card>

                                    {/* Email OTP Card - Always visible, greyed out based on state */}
                                    <Card className={cn(
                                        "relative transition-all border-2",
                                        mfaPolicy === 'disabled' || !emailConfigStatus?.enabled || !emailConfigStatus?.configValid
                                            ? "opacity-50 grayscale cursor-not-allowed"
                                            : "cursor-pointer hover:border-primary/50",
                                        authValues.mfa?.methods?.includes('email') ? "border-primary bg-primary/5" : "border-transparent"
                                    )}>
                                        <div className="absolute top-2 right-2">
                                            <Checkbox
                                                checked={authValues.mfa?.methods?.includes('email')}
                                                disabled={mfaPolicy === 'disabled' || !emailConfigStatus?.enabled || !emailConfigStatus?.configValid}
                                                onCheckedChange={(checked) => {
                                                    const current = form.getValues('mfa.methods') || [];
                                                    if (checked) {
                                                        form.setValue('mfa.methods', [...current, 'email']);
                                                    } else {
                                                        form.setValue('mfa.methods', current.filter(m => m !== 'email'));
                                                    }
                                                }}
                                            />
                                        </div>
                                        <CardHeader>
                                            <Mail className="h-8 w-8 mb-2 text-primary" />
                                            <CardTitle className="text-base">{t('authPage.emailOtp')}</CardTitle>
                                            <CardDescription>{t('authPage.emailOtpDescription')}</CardDescription>
                                        </CardHeader>
                                        <CardContent>
                                            {!emailConfigStatus?.enabled ? (
                                                <div className="space-y-2">
                                                    <Badge variant="outline" className="border-muted-foreground text-muted-foreground">
                                                        {t('authPage.featureDisabled')}
                                                    </Badge>
                                                    <p className="text-xs text-muted-foreground">
                                                        {t('authPage.emailFeatureDisabled')}
                                                    </p>
                                                    <Button
                                                        variant="link"
                                                        size="sm"
                                                        className="h-auto p-0 text-xs"
                                                        type="button"
                                                        onClick={() => window.location.href = '/settings/email'}
                                                    >
                                                        <Settings className="h-3 w-3 mr-1" />
                                                        {t('authPage.enableInEmailSettings')}
                                                    </Button>
                                                </div>
                                            ) : !emailConfigStatus?.configValid ? (
                                                <div className="space-y-2">
                                                    <Badge variant="outline" className="border-amber-500 text-amber-600">
                                                        {t('authPage.configurationRequired')}
                                                    </Badge>
                                                    <p className="text-xs text-muted-foreground">
                                                        {t('authPage.emailSendingNotConfigured')}
                                                    </p>
                                                    <Button
                                                        variant="link"
                                                        size="sm"
                                                        className="h-auto p-0 text-xs"
                                                        type="button"
                                                        onClick={() => window.location.href = '/settings/email'}
                                                    >
                                                        <Settings className="h-3 w-3 mr-1" />
                                                        {t('authPage.configureEmailSettings')}
                                                    </Button>
                                                </div>
                                            ) : (
                                                <Badge variant="secondary">{t('authPage.badges.available')}</Badge>
                                            )}
                                        </CardContent>
                                    </Card>
                                </div>
                            </div>
                        </TabsContent>

                        {/* PASSKEYS TAB */}
                        <TabsContent value="passkeys" className="space-y-6">
                            <Card>
                                <CardHeader>
                                    <div className="flex items-start justify-between">
                                        <div className="space-y-1">
                                            <CardTitle>{t('authPage.passkeysTitle')}</CardTitle>
                                            <CardDescription>
                                                {t('authPage.passkeysDescription')}
                                            </CardDescription>
                                        </div>
                                        <FormField
                                            control={form.control}
                                            name="passkeys.enabled"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormControl>
                                                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                                                    </FormControl>
                                                </FormItem>
                                            )}
                                        />
                                    </div>
                                </CardHeader>
                                {authValues.passkeys?.enabled && (
                                    <CardContent className="space-y-6 animate-in fade-in slide-in-from-top-2">
                                        {/* Inline Alert - New */}
                                        <div className="bg-primary/10 text-primary-900 dark:text-primary-100 rounded-md p-3 flex gap-3 text-sm items-start border border-primary/20">
                                            <Info className="h-4 w-4 mt-0.5 shrink-0 text-blue-500" />
                                            <p>{t('authPage.passkeysInfo')}</p>
                                        </div>

                                        {/* Password Fallback Alert - Replaces Checkbox */}
                                        <Alert variant="default" className="bg-muted border-none">
                                            <Info className="h-4 w-4 text-blue-500" />
                                            <AlertTitle>{t('authPage.passwordFallbackTitle')}</AlertTitle>
                                            <AlertDescription>
                                                {t('authPage.passwordFallbackDescription')}
                                            </AlertDescription>
                                        </Alert>

                                        {/* Adoption Block - New (Read-only) */}
                                        <div className="border rounded-lg p-4 space-y-3">
                                            <h4 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">{t('authPage.adoption')}</h4>
                                            <div className="flex items-center gap-8">
                                                <div className="flex items-center gap-2">
                                                    <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                                                        <User className="h-4 w-4 text-muted-foreground" />
                                                    </div>
                                                    <div>
                                                        <p className="text-2xl font-bold">0</p>
                                                        <p className="text-xs text-muted-foreground">{t('common.users')}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                                                        <Laptop className="h-4 w-4 text-muted-foreground" />
                                                    </div>
                                                    <div>
                                                        <p className="text-2xl font-bold">0</p>
                                                        <p className="text-xs text-muted-foreground">{t('authPage.devices')}</p>
                                                    </div>
                                                </div>
                                            </div>
                                            <p className="text-xs text-muted-foreground pt-1">{t('authPage.noPasskeysRegistered')}</p>
                                        </div>
                                    </CardContent>
                                )}
                            </Card>
                        </TabsContent>

                        {/* REQUIREMENTS TAB - Modern Premium Design */}
                        <TabsContent value="requirements" className="space-y-6">
                            <div className={cn(
                                "relative rounded-xl border bg-gradient-to-br from-background to-muted/30 overflow-hidden transition-all duration-300",
                                (mfaPolicy === 'disabled' && !authValues.passkeys?.enabled) && "opacity-50 pointer-events-none"
                            )}>
                                {/* Decorative accent */}
                                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-primary/60 via-primary to-primary/60" />

                                <div className="p-6 space-y-6">
                                    {/* Header */}
                                    <div className="flex items-start justify-between">
                                        <div className="space-y-1">
                                            <div className="flex items-center gap-3">
                                                <div className="p-2 rounded-lg bg-primary/10">
                                                    <Lock className="h-5 w-5 text-primary" />
                                                </div>
                                                <div>
                                                    <h3 className="text-lg font-semibold tracking-tight">{t('authPage.accessRequirementsTitle')}</h3>
                                                    <p className="text-sm text-muted-foreground">{t('authPage.accessRequirementsDescription')}</p>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Disabled state message */}
                                    {(mfaPolicy === 'disabled' && !authValues.passkeys?.enabled) && (
                                        <div className="flex items-center gap-3 p-4 rounded-lg bg-muted/50 border border-dashed">
                                            <Info className="h-5 w-5 text-blue-500 shrink-0" />
                                            <p className="text-sm text-muted-foreground">
                                                {t('authPage.accessRequirementsDisabled')}
                                            </p>
                                        </div>
                                    )}

                                    {/* Requirements Grid */}
                                    {(mfaPolicy !== 'disabled' || authValues.passkeys?.enabled) && (
                                        <div className="grid gap-4">
                                            {/* Admin Role */}
                                            <div className="group relative p-5 rounded-lg border bg-card hover:shadow-md transition-all duration-200">
                                                <div className="space-y-4">
                                                    <div className="flex items-center gap-3">
                                                        <div className="p-2.5 rounded-full bg-amber-500/10 group-hover:bg-amber-500/20 transition-colors">
                                                            <ShieldCheck className="h-5 w-5 text-amber-600" />
                                                        </div>
                                                        <div>
                                                            <div className="flex items-center gap-2">
                                                                <h4 className="font-medium">{t('authPage.roles.administrators')}</h4>
                                                                <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-600">{t('authPage.roles.highPrivilege')}</Badge>
                                                            </div>
                                                            <p className="text-sm text-muted-foreground mt-0.5">{t('authPage.roles.administratorsDescription')}</p>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        {mfaPolicy !== 'disabled' && (
                                                            <Button
                                                                type="button"
                                                                variant={authValues.requirements?.admin?.mfa ? 'default' : 'outline'}
                                                                size="sm"
                                                                className={cn(
                                                                    "gap-2 transition-all",
                                                                    authValues.requirements?.admin?.mfa && "bg-primary text-primary-foreground"
                                                                )}
                                                                onClick={() => form.setValue('requirements.admin.mfa', !authValues.requirements?.admin?.mfa)}
                                                            >
                                                                <Smartphone className="h-4 w-4" />
                                                                MFA
                                                                {authValues.requirements?.admin?.mfa && <CheckCircle2 className="h-3.5 w-3.5" />}
                                                            </Button>
                                                        )}
                                                        {authValues.passkeys?.enabled && (
                                                            <Button
                                                                type="button"
                                                                variant={authValues.requirements?.admin?.passkeys ? 'default' : 'outline'}
                                                                size="sm"
                                                                className={cn(
                                                                    "gap-2 transition-all",
                                                                    authValues.requirements?.admin?.passkeys && "bg-primary text-primary-foreground"
                                                                )}
                                                                onClick={() => form.setValue('requirements.admin.passkeys', !authValues.requirements?.admin?.passkeys)}
                                                            >
                                                                <Key className="h-4 w-4" />
                                                                Passkeys
                                                                {authValues.requirements?.admin?.passkeys && <CheckCircle2 className="h-3.5 w-3.5" />}
                                                            </Button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* User Role */}
                                            <div className="group relative p-5 rounded-lg border bg-card hover:shadow-md transition-all duration-200">
                                                <div className="space-y-4">
                                                    <div className="flex items-center gap-3">
                                                        <div className="p-2.5 rounded-full bg-blue-500/10 group-hover:bg-blue-500/20 transition-colors">
                                                            <UserCog className="h-5 w-5 text-blue-600" />
                                                        </div>
                                                        <div>
                                                            <div className="flex items-center gap-2">
                                                                <h4 className="font-medium">{t('authPage.roles.users')}</h4>
                                                                <Badge variant="outline" className="text-xs border-blue-500/50 text-blue-600">{t('authPage.roles.standard')}</Badge>
                                                            </div>
                                                            <p className="text-sm text-muted-foreground mt-0.5">{t('authPage.roles.usersDescription')}</p>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        {mfaPolicy !== 'disabled' && (
                                                            <Button
                                                                type="button"
                                                                variant={authValues.requirements?.user?.mfa ? 'default' : 'outline'}
                                                                size="sm"
                                                                className={cn(
                                                                    "gap-2 transition-all",
                                                                    authValues.requirements?.user?.mfa && "bg-primary text-primary-foreground"
                                                                )}
                                                                onClick={() => form.setValue('requirements.user.mfa', !authValues.requirements?.user?.mfa)}
                                                            >
                                                                <Smartphone className="h-4 w-4" />
                                                                MFA
                                                                {authValues.requirements?.user?.mfa && <CheckCircle2 className="h-3.5 w-3.5" />}
                                                            </Button>
                                                        )}
                                                        {authValues.passkeys?.enabled && (
                                                            <Button
                                                                type="button"
                                                                variant={authValues.requirements?.user?.passkeys ? 'default' : 'outline'}
                                                                size="sm"
                                                                className={cn(
                                                                    "gap-2 transition-all",
                                                                    authValues.requirements?.user?.passkeys && "bg-primary text-primary-foreground"
                                                                )}
                                                                onClick={() => form.setValue('requirements.user.passkeys', !authValues.requirements?.user?.passkeys)}
                                                            >
                                                                <Key className="h-4 w-4" />
                                                                Passkeys
                                                                {authValues.requirements?.user?.passkeys && <CheckCircle2 className="h-3.5 w-3.5" />}
                                                            </Button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Info footer */}
                                    {(mfaPolicy !== 'disabled' || authValues.passkeys?.enabled) && (
                                        <p className="text-xs text-muted-foreground pt-2 border-t">
                                            {t('authPage.nextLoginPrompt')}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </TabsContent>

                        {/* SESSIONS TAB */}
                        <TabsContent value="sessions" className="space-y-6">
                            <Card>
                                <CardHeader>
                                    <CardTitle>{t('authPage.sessionPoliciesTitle')}</CardTitle>
                                    <CardDescription>{t('authPage.sessionPoliciesDescription')}</CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-6">
                                    <FormField
                                        control={form.control}
                                        name="session.timeout"
                                        render={({ field }) => (
                                            <FormItem className="space-y-2">
                                                <FormLabel>{t('authPage.autoLogoutAfterInactivity')}</FormLabel>
                                                <div className="flex items-center gap-4">
                                                    <FormControl>
                                                        <div className="flex items-center space-x-2">
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="icon"
                                                                aria-label={t('common.decrease')}
                                                                className="h-10 w-10 shrink-0"
                                                                onClick={() => {
                                                                    const val = parseInt(String(field.value) || '0', 10);
                                                                    if (val > 5) field.onChange(val - 5);
                                                                }}
                                                                disabled={parseInt(String(field.value) || '0', 10) <= 5}
                                                            >
                                                                <Minus className="h-4 w-4" />
                                                            </Button>
                                                            <div className="w-24">
                                                                <Input
                                                                    type="number"
                                                                    className="text-center font-medium [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                                    {...field}
                                                                    value={parseInt(String(field.value) || '0', 10)}
                                                                    onChange={(e) => field.onChange(parseInt(e.target.value) || 0)}
                                                                />
                                                            </div>
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="icon"
                                                                aria-label={t('common.increase')}
                                                                className="h-10 w-10 shrink-0"
                                                                onClick={() => {
                                                                    const val = parseInt(String(field.value) || '0', 10);
                                                                    field.onChange(val + 5);
                                                                }}
                                                            >
                                                                <Plus className="h-4 w-4" />
                                                            </Button>
                                                        </div>
                                                    </FormControl>
                                                    <span className="text-sm text-muted-foreground">{t('authPage.apiTokensUnaffected')}</span>
                                                </div>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <Separator />

                                    <FormField
                                        control={form.control}
                                        name="session.secureActions"
                                        render={({ field }) => (
                                            <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4">
                                                <div className="space-y-0.5">
                                                    <FormLabel className="text-base">{t('authPage.secureActions')}</FormLabel>
                                                    <FormDescription>
                                                        {t('authPage.secureActionsDescription')}
                                                    </FormDescription>
                                                </div>
                                                <FormControl>
                                                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                                                </FormControl>
                                            </FormItem>
                                        )}
                                    />

                                    <div className="pt-4 flex justify-end">
                                        <Button type="button" disabled variant="outline" className="opacity-50 text-destructive border-destructive/50 hover:bg-destructive/10">
                                            {t('authPage.invalidateAllSessionsSoon')}
                                        </Button>
                                    </div>
                                </CardContent>
                            </Card>
                        </TabsContent>

                    </Tabs>
                </form>
            </Form>
        </div>
    );
}
