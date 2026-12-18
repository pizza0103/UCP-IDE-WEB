// Three-path architecture: AIS has no CAN route; Flight has no AIS route.
// Pure boundary shared by Data Hub button states and callable entry points.
export const ROUTES = Object.freeze({
  AIS_RS232: 'AIS_RS232',
  FLIGHT_UART: 'FLIGHT_UART',
  RS232_GATEWAY: 'RS232_GATEWAY',
  DIRECT_DBC_CAN: 'DIRECT_DBC_CAN'
});

export function routeDecision(dataset, route) {
  if (!dataset) return { allowed: false, reason: 'DATASET_NOT_REGISTERED' };
  if (!dataset.dataset_id) return { allowed: false, reason: 'DATASET_ID_MISSING' };
  if (dataset.errors?.length) return { allowed: false, reason: 'DATASET_PARSE_ERRORS' };
  if (dataset.profile === 'AIS' && route === ROUTES.AIS_RS232)
    return { allowed: true, reason: 'OK' };
  if (
    dataset.profile === 'FLIGHT' &&
    (route === ROUTES.FLIGHT_UART ||
      route === ROUTES.RS232_GATEWAY ||
      route === ROUTES.DIRECT_DBC_CAN)
  )
    return { allowed: true, reason: 'OK' };
  return { allowed: false, reason: 'ROUTE_PROFILE_FORBIDDEN' };
}

export function requireRoute(dataset, route, requestedId = undefined) {
  const check = routeDecision(dataset, route);
  if (!check.allowed)
    throw Error(`${check.reason}: ${route} / ${dataset?.profile ?? 'NO_DATASET'}`);
  if (requestedId !== undefined && dataset.dataset_id !== requestedId)
    throw Error('DATASET_ID_MISMATCH');
  return dataset;
}
