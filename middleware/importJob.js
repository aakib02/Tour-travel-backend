import crypto from 'node:crypto';
import ImportJob from '../models/importJob.js';
export default async function trackImport(req, res, next) {
  if (req.query.dryRun === 'true' || !req.file?.buffer) return next();
  try {
    const domain = req.baseUrl.split('/').pop();
    const key = crypto.createHash('sha256').update(`${req.user.id}:${domain}:`).update(req.file.buffer).digest('hex');
    let job = await ImportJob.findOne({ key });
    if (!job) {
      try { job = await ImportJob.create({ key, actor: req.user.id, domain, status: 'failed' }); }
      catch (err) { if (err.code !== 11000) throw err; job = await ImportJob.findOne({ key }); }
    }
    if (job.status === 'completed') return res.json(job.result);
    const leased = await ImportJob.findOneAndUpdate({ _id: job._id, $or: [{ status: { $ne: 'running' } }, { leaseUntil: { $lte: new Date() } }] }, { $set: { status: 'running', leaseUntil: new Date(Date.now() + 15 * 60_000) }, $inc: { attempts: 1 } }, { returnDocument: 'after' });
    if (!leased) return res.status(409).json({ message: 'This import is already running', jobId: job._id });
    const json = res.json.bind(res);
    res.json = (body) => {
      res.json = json;
      const status = res.statusCode >= 400 ? 'failed' : body.data?.failedCount > 0 ? 'partial' : 'completed';
      const output = { ...body, jobId: String(job._id) };
      ImportJob.updateOne({ _id: job._id }, { $set: { status, result: output, leaseUntil: null } })
        .then(() => json(output)).catch(next);
      return res;
    };
    next();
  } catch (err) { next(err); }
}
