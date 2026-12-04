import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAnalyticsPeriod,
  createOwnerAnalyticsService
} from './owner-analytics.js';

const now = new Date('2026-12-03T18:30:00Z');

test('Reporting month uses the Philippines calendar', () => {
  assert.deepEqual(resolveAnalyticsPeriod({}, now), {
    month: '2026-12',
    start: '2026-12-01',
    endExclusive: '2026-12-05',
    today: '2026-12-04'
  });
});

test('Historical month has an exclusive next-month boundary', () => {
  const period = resolveAnalyticsPeriod({month:'2026-11'}, now);
  assert.equal(period.start,'2026-11-01');
  assert.equal(period.endExclusive,'2026-12-01');
});

test('February handles leap years', () => {
  const period = resolveAnalyticsPeriod({month:'2024-02'}, now);
  assert.equal(period.endExclusive,'2024-03-01');
});

test('Invalid, duplicate and future reporting filters are rejected', () => {
  for (const query of [
    {month:'2026-13'},
    {month:'2027-01'},
    {month:['2026-11','2026-12']},
    {month:'2026-12',unexpected:'x'},
    {month:"2026-12' OR 1=1"}
  ]) assert.equal(resolveAnalyticsPeriod(query,now),null);
});

test('Invalid month never accesses the database', async () => {
  const service = createOwnerAnalyticsService({
    db: {
      async getConnection() {
        assert.fail('Database must not be accessed');
      }
    },
    clock: () => now
  });

  assert.deepEqual(
    await service.overview({month:'invalid'}),
    {success:false,code:'VALIDATION_ERROR'}
  );
});

test('Overview separates period metrics from current snapshots', async () => {
  const calls = [];
  let released = false;

  const service = createOwnerAnalyticsService({
    clock: () => now,
    db: {
      async getConnection() {
        return {
          async execute(sql,params) {
            calls.push({sql,params});
            return [[{
              invoicedSales:'100000.25',
              verifiedCollections:'20000.10',
              outstandingReceivables:'80000.15',
              overdueReceivables:'0.00',
              activeJobs:'2',
              overdueJobs:'1',
              completedJobs:'3',
              unresolvedShortages:'1',
              readyForDispatchJobs:'2',
              inTransitShipments:'1',
              deliveredShipments:'4'
            }]];
          },
          release() { released = true; }
        };
      }
    }
  });

  const result = await service.overview({month:'2026-11'});

  assert.equal(result.success,true);
  assert.equal(result.data.periodMetrics.invoicedSales,'100000.25');
  assert.equal(result.data.periodMetrics.completedJobs,3);
  assert.equal(result.data.liveSnapshot.activeJobs,2);
  assert.equal(result.data.liveSnapshot.overdueJobs,1);
  assert.equal(result.data.liveSnapshot.outstandingReceivables,'80000.15');
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].params,[
    '2026-11-01','2026-12-01','2026-12-04'
  ]);
  assert.match(calls[0].sql,/^\s*WITH bounds/);
  assert.match(calls[0].sql,/approval_status='approved'/);
  assert.match(calls[0].sql,/completed_at IS NULL/);
  assert.equal(released,true);
});
