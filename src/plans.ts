import type { MemberPlan } from './contract.ts'
import type { Plan } from './db.ts'
import { addMonths } from './time.ts'

/** A plan is active only when both the payment and the HMO enrolment are confirmed. */
export const isActive = (plan: Plan) => plan.paymentConfirmedAt !== null && plan.enrolmentConfirmedAt !== null

/** A year from the day the plan became active, unless a later date was set. */
function renewalDate({ renewsAt, paymentConfirmedAt, enrolmentConfirmedAt }: Plan) {
  if (renewsAt || !paymentConfirmedAt || !enrolmentConfirmedAt) return renewsAt
  return addMonths(paymentConfirmedAt > enrolmentConfirmedAt ? paymentConfirmedAt : enrolmentConfirmedAt, 12)
}

export function describePlan(plan: Plan): MemberPlan {
  return {
    id: plan._id.toHexString(),
    plan: plan.plan,
    recipient: plan.recipient,
    frequency: plan.frequency,
    payment: plan.payment,
    amount: plan.amount,
    status: isActive(plan) ? 'active' : 'pending',
    paymentConfirmed: plan.paymentConfirmedAt !== null,
    enrolmentConfirmed: plan.enrolmentConfirmedAt !== null,
    nextContributionAt: plan.nextContributionAt?.toISOString() ?? null,
    renewsAt: renewalDate(plan)?.toISOString() ?? null,
    levelProgress: plan.levelProgress,
    recurring: plan.payment !== 'manual' && (plan.recurring ?? true),
    requestedPlan: plan.requestedPlan ?? null,
  }
}
