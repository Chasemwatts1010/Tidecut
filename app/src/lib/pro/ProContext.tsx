// Tidecut Pro subscription state (RevenueCat + Apple in-app purchases), shared by every screen.
//
// RevenueCat's app user ID is the Tidecut account ID (guest or Apple), the same account the
// backend sees, so the backend can check Pro with RevenueCat before allowing unlimited
// find scans, and Pro follows the account to a new phone.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import Purchases, { type CustomerInfo, type PurchasesError, type PurchasesPackage } from 'react-native-purchases';

import { useAuth } from '../account/AuthContext';
import { loadCachedPro, saveCachedPro, type CachedPro } from '../storage';
import { REVENUECAT_IOS_KEY } from './config';
import { PRO_ENTITLEMENT } from './plan';
import { t, tk } from '../i18n';

/**
 * - loading: setting up
 * - ready: purchases work
 * - unavailable: not on iPhone, or no RevenueCat key in this build
 * - error: the store couldn't be reached (Pro status falls back to the last one saved)
 */
export type StoreStatus = 'loading' | 'ready' | 'unavailable' | 'error';
export type PurchaseOutcome = 'purchased' | 'cancelled' | 'pending' | 'failed';

export interface ProSubscription {
  /** Ends (or renews) at this time; null if it has no end date. */
  expiresAt: string | null;
  willRenew: boolean;
  inTrial: boolean;
  /** Billing problem detected (Apple is retrying the payment). */
  billingIssue: boolean;
}

/** One way to pay for Pro: a package from the current RevenueCat offering. */
export interface ProPlan {
  pkg: PurchasesPackage;
  /** Whether this Apple ID can still get this plan's free trial (null = unknown). */
  trialEligible: boolean | null;
}

interface ProState {
  isPro: boolean;
  subscription: ProSubscription | null;
  status: StoreStatus;
  /** Why the store is unavailable or failed, in plain words. */
  statusMessage: string | null;
  /** The plans on sale, annual first. Empty until the store answers. */
  plans: readonly ProPlan[];
  purchase: (pkg: PurchasesPackage) => Promise<{ outcome: PurchaseOutcome; message?: string }>;
  restore: () => Promise<{ restored: boolean; message?: string }>;
  refresh: () => Promise<void>;
  manageSubscription: () => Promise<void>;
  /** After a guest's data merged into another account: move this phone's subscription to it. */
  transferPurchases: () => Promise<void>;
}

const Ctx = createContext<ProState | null>(null);

/** Why purchases can't work in this build at all (known before anything loads). */
const UNAVAILABLE: string | null =
  Platform.OS !== 'ios' ? tk('Tidecut Pro is sold through the App Store. Subscribe in the iPhone app.')
    : !REVENUECAT_IOS_KEY ? tk('Subscriptions aren’t set up in this build (no RevenueCat key).')
      : null;

function stillValid(c: CachedPro | null): boolean {
  return !!c?.active && (c.expiresAt === null || Date.parse(c.expiresAt) > Date.now());
}

function subscriptionFrom(info: CustomerInfo): ProSubscription | null {
  const ent = info.entitlements.active[PRO_ENTITLEMENT];
  if (!ent) return null;
  return {
    expiresAt: ent.expirationDate,
    willRenew: ent.willRenew,
    inTrial: ent.periodType === 'TRIAL',
    billingIssue: !!ent.billingIssueDetectedAt,
  };
}

function errorMessage(e: unknown): string {
  const err = e as Partial<PurchasesError> | null;
  if (err?.code === Purchases.PURCHASES_ERROR_CODE.NETWORK_ERROR) return t('Can’t reach the App Store. Check your connection and try again.');
  if (err?.code === Purchases.PURCHASES_ERROR_CODE.PURCHASE_NOT_ALLOWED_ERROR) return t('Purchases aren’t allowed on this device (check Screen Time restrictions).');
  return err?.message || (e instanceof Error ? e.message : t('Something went wrong with the App Store. Try again.'));
}

type Eligibility = Awaited<ReturnType<typeof Purchases.checkTrialOrIntroductoryPriceEligibility>>;

function trialEligibility(elig: Eligibility, productId: string): boolean | null {
  const s = elig[productId]?.status;
  return s === Purchases.INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE ? true
    : s === Purchases.INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_INELIGIBLE ? false : null;
}

export function ProProvider({ children }: { children: ReactNode }) {
  const accountId = useAuth().user?.id ?? null;
  const [subscription, setSubscription] = useState<ProSubscription | null>(null);
  const [cached, setCached] = useState<CachedPro | null>(null);
  const [status, setStatus] = useState<StoreStatus>(UNAVAILABLE ? 'unavailable' : 'loading');
  const [statusMessage, setStatusMessage] = useState<string | null>(() => (UNAVAILABLE ? t(UNAVAILABLE) : null));
  const [plans, setPlans] = useState<readonly ProPlan[]>([]);
  const [live, setLive] = useState(false); // true once RevenueCat has answered at least once
  const configured = useRef(false);

  const apply = useCallback((info: CustomerInfo) => {
    const sub = subscriptionFrom(info);
    setSubscription(sub);
    setLive(true);
    const c: CachedPro = { active: !!sub, expiresAt: sub?.expiresAt ?? null, checkedAt: new Date().toISOString() };
    setCached(c);
    saveCachedPro(c);
  }, []);

  const loadOffering = useCallback(async () => {
    const offerings = await Purchases.getOfferings();
    const current = offerings.current;
    let pkgs = [current?.annual, current?.monthly].filter((x): x is PurchasesPackage => !!x);
    if (!pkgs.length) pkgs = current?.availablePackages.slice(0, 1) ?? [];
    let elig: Eligibility = {};
    if (pkgs.length) {
      try {
        elig = await Purchases.checkTrialOrIntroductoryPriceEligibility(pkgs.map((x) => x.product.identifier));
      } catch {
        // Unknown eligibility: the paywall mentions the trial without promising it.
      }
    }
    setPlans(pkgs.map((pkg) => ({ pkg, trialEligible: trialEligibility(elig, pkg.product.identifier) })));
  }, []);

  const refresh = useCallback(async () => {
    if (!configured.current) return;
    try {
      apply(await Purchases.getCustomerInfo());
      await loadOffering();
      setStatus('ready');
      setStatusMessage(null);
    } catch (e) {
      setStatus('error');
      setStatusMessage(errorMessage(e));
    }
  }, [apply, loadOffering]);

  useEffect(() => {
    let cancelled = false;
    // The saved status belongs to the account: read it again when the account changes.
    loadCachedPro().then((c) => !cancelled && setCached(c));
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  useEffect(() => {
    let cancelled = false;
    if (UNAVAILABLE || !accountId) {
      return () => {
        cancelled = true;
      };
    }

    const listener = (info: CustomerInfo) => !cancelled && apply(info);
    (async () => {
      try {
        if (__DEV__) await Purchases.setLogLevel(Purchases.LOG_LEVEL.DEBUG);
        if (!configured.current) {
          Purchases.configure({ apiKey: REVENUECAT_IOS_KEY, appUserID: accountId });
          configured.current = true;
        } else {
          // Signed in to another account, signed out, or deleted the account.
          setLive(false);
          apply((await Purchases.logIn(accountId)).customerInfo);
        }
        Purchases.addCustomerInfoUpdateListener(listener);
        if (!cancelled) await refresh();
      } catch (e) {
        if (!cancelled) {
          setStatus('error');
          setStatusMessage(errorMessage(e));
        }
      }
    })();
    return () => {
      cancelled = true;
      Purchases.removeCustomerInfoUpdateListener(listener);
    };
  }, [apply, refresh, accountId]);

  const transferPurchases = useCallback(async () => {
    if (!configured.current) return;
    try {
      await Purchases.syncPurchases(); // sends this phone's App Store receipt to the current account
      await refresh();
    } catch (e) {
      console.warn('Couldn’t move the subscription to this account', e);
    }
  }, [refresh]);

  const purchase = useCallback(async (pkg: PurchasesPackage): Promise<{ outcome: PurchaseOutcome; message?: string }> => {
    if (!configured.current) return { outcome: 'failed', message: statusMessage ?? t('The App Store isn’t available.') };
    try {
      const { customerInfo } = await Purchases.purchasePackage(pkg);
      apply(customerInfo);
      return customerInfo.entitlements.active[PRO_ENTITLEMENT]
        ? { outcome: 'purchased' }
        : { outcome: 'failed', message: t('The purchase went through but Pro didn’t turn on. Tap Restore purchases.') };
    } catch (e) {
      const code = (e as Partial<PurchasesError>)?.code;
      if (code === Purchases.PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return { outcome: 'cancelled' };
      if (code === Purchases.PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) {
        return { outcome: 'pending', message: t('Your purchase is waiting for approval. Pro turns on as soon as it’s approved.') };
      }
      return { outcome: 'failed', message: errorMessage(e) };
    }
  }, [apply, statusMessage]);

  const restore = useCallback(async (): Promise<{ restored: boolean; message?: string }> => {
    if (!configured.current) return { restored: false, message: statusMessage ?? t('The App Store isn’t available.') };
    try {
      const info = await Purchases.restorePurchases();
      apply(info);
      return info.entitlements.active[PRO_ENTITLEMENT]
        ? { restored: true }
        : { restored: false, message: t('No active Tidecut Pro subscription was found for this Apple ID.') };
    } catch (e) {
      return { restored: false, message: errorMessage(e) };
    }
  }, [apply, statusMessage]);

  const manageSubscription = useCallback(async () => {
    if (configured.current) await Purchases.showManageSubscriptions();
  }, []);

  // Before RevenueCat answers (or when it can't be reached), trust the last saved status
  // until that subscription period ends.
  const isPro = live ? !!subscription : stillValid(cached);

  const value = useMemo<ProState>(() => ({
    isPro, subscription, status, statusMessage, plans, purchase, restore, refresh, manageSubscription,
    transferPurchases,
  }), [isPro, subscription, status, statusMessage, plans, purchase, restore, refresh, manageSubscription,
    transferPurchases]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePro(): ProState {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePro must be used inside ProProvider');
  return v;
}
