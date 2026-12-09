import mongoose from 'mongoose';

/**
 * Runs DB work inside a MongoDB multi-document transaction when connected to a
 * replica set / sharded cluster (e.g. MongoDB Atlas). Falls back cleanly to
 * non-session execution on standalone development/CI MongoDB instances.
 */
export const runInTransaction = async (workFn) => {
  const topologyType = mongoose.connection.client?.topology?.description?.type;
  const supportsTransactions =
    topologyType === 'ReplicaSetWithPrimary' || topologyType === 'Sharded';

  if (!supportsTransactions) {
    const fallbackResult = await workFn(null);
    return { result: fallbackResult, transactional: false };
  }

  const session = await mongoose.startSession();
  try {
    let txResult;
    await session.withTransaction(async () => {
      txResult = await workFn(session);
    });
    return { result: txResult, transactional: true };
  } catch (err) {
    const msg = String(err?.message || '');
    const isStandaloneErr =
      err?.code === 20 ||
      msg.includes('Transaction numbers are only allowed on a replica set') ||
      msg.includes('does not support transactions');
    if (isStandaloneErr) {
      const fallbackResult = await workFn(null);
      return { result: fallbackResult, transactional: false };
    }
    throw err;
  } finally {
    await session.endSession();
  }
};
