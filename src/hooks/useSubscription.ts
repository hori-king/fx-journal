import { useEffect, useRef, useState } from "react";
import { loadMySubscription, type UserSubscription } from "../services/subscriptionService";
import { logSafeError } from "../services/safeErrorLog";

export function useSubscription(
  userId: string | null,
  onSubscriptionLoaded?: (subscription: UserSubscription) => void,
) {
  const onSubscriptionLoadedRef = useRef(onSubscriptionLoaded);

  useEffect(() => {
    onSubscriptionLoadedRef.current = onSubscriptionLoaded;
  }, [onSubscriptionLoaded]);

  const [result, setResult] = useState<{
    userId: string;
    subscription?: UserSubscription;
    error?: string;
    loading?: boolean;
  } | null>(null);

  useEffect(() => {
    let isActive = true;
    let requestInProgress = false;
    let lastRefreshAt = 0;

    if (!userId) return;

    const refreshSubscription = async (hideCurrentPlan: boolean) => {
      if (!isActive || requestInProgress) return;
      requestInProgress = true;
      lastRefreshAt = Date.now();
      if (hideCurrentPlan) setResult({ userId, loading: true });

      try {
        const currentSubscription = await loadMySubscription(userId);
        if (isActive) {
          setResult({ userId, subscription: currentSubscription });
          onSubscriptionLoadedRef.current?.(currentSubscription);
        }
      } catch (loadError: unknown) {
        logSafeError("プラン情報の読み込みに失敗しました", loadError);
        if (isActive) setResult({ userId, error: "プラン情報を取得できませんでした。" });
      } finally {
        requestInProgress = false;
      }
    };

    const refreshOnReturn = () => {
      if (document.visibilityState === "hidden" || Date.now() - lastRefreshAt < 3000) return;
      void refreshSubscription(true);
    };

    void refreshSubscription(false);
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);

    return () => {
      isActive = false;
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [userId]);

  const currentResult = result?.userId === userId ? result : null;
  return {
    subscription: currentResult?.subscription ?? null,
    error: currentResult?.error ?? null,
  };
}
