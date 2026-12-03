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
  } | null>(null);

  useEffect(() => {
    let isActive = true;

    if (!userId) return;

    loadMySubscription(userId)
      .then((currentSubscription) => {
        if (isActive) {
          setResult({ userId, subscription: currentSubscription });
          onSubscriptionLoadedRef.current?.(currentSubscription);
        }
      })
      .catch((loadError: unknown) => {
        logSafeError("プラン情報の読み込みに失敗しました", loadError);
        if (isActive) setResult({ userId, error: "プラン情報を取得できませんでした。" });
      });

    return () => {
      isActive = false;
    };
  }, [userId]);

  const currentResult = result?.userId === userId ? result : null;
  return {
    subscription: currentResult?.subscription ?? null,
    error: currentResult?.error ?? null,
  };
}
