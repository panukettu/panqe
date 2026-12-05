/** Native close events require a synchronous veto; preparation may save asynchronously. */
export const createCloseGuard = (hooks: {
  prepare: () => Promise<boolean>;
  close: () => void;
  onError: (error: unknown) => void;
}) => {
  let approved = false;
  let pending: Promise<void> | undefined;
  return {
    request: () => {
      if (approved) return true;
      pending ??= Promise.resolve()
        .then(hooks.prepare)
        .then((allow) => {
          if (allow) {
            approved = true;
            hooks.close();
          }
        })
        .catch((error: unknown) => {
          approved = false;
          hooks.onError(error);
        })
        .finally(() => {
          pending = undefined;
        });
      return false;
    },
    approve: () => {
      approved = true;
    },
    reset: () => {
      approved = false;
    },
    settled: () => pending ?? Promise.resolve(),
  };
};
