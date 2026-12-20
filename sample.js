'use strict';

// A deterministic, synthetic session. No project logs are opened on startup.
function sampleSession() {
  const source = 'ejb-gateway.log';
  const events = [];
  let seed = 712;
  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-axxx-xxxxxxxxxxxx'.replaceAll('x', () => {
      seed = seed * 16807 % 2147483647;
      return (seed % 16).toString(16);
    });
  }
  const specs = [
    ['PaymentAdd', 348], ['BalanceInq', 126], ['GetCust', 512, 'error'], ['BillInq', 94],
    ['PmtHistory', 215], ['DebitAdd', 1204, 'partial'], ['AccountInq', 182], ['PaymentAdd', 406],
    ['DebitRev', 724, 'error'], ['GetBiller', 158], ['BalanceInq', 80], ['GetCust', 260]
  ];
  const anchor = new Date(2026, 11, 17, 14, 32, 8, 124).getTime();
  for (let n = 23; n >= 0; n--) {
    const [name, ms, state] = specs[n % specs.length];
    const start = anchor - n * 12828 - (n % 4) * 562;
    const id = uuid();
    const thread = 'default task-' + (16 + n % 5);
    function emit(event, offset) {
      events.push({ source, thread, time: start + offset, async: id, ...event });
    }
    function call(service, operation, offset, length, format, root = false) {
      const request = root ? id : uuid();
      const caller = root ? 'Client' : 'Gateway';
      const status = state === 'error' ? '500' : '200';
      for (const kind of ['request', 'response']) {
        const outbound = kind === 'request';
        if (state === 'partial' && !outbound) continue;
        const code = operation + (outbound ? 'Rq' : 'Rs');
        const sender = outbound ? caller : service;
        const receiver = outbound ? service : caller;
        const header = { MsgCode: code, RqUID: request, AsyncRqUID: id, Sender: sender, Receiver: receiver };
        const data = outbound
          ? { channel: 'MOBILE', currency: 'EGP', amount: 250, retry: false }
          : { StatusCode: Number(status), description: status === '200' ? 'Success' : 'Service unavailable' };
        const tag = outbound ? 'Request' : 'Response';
        const xml = fields => Object.entries(fields).map(([key, value]) => '<' + key + '>' + value + '</' + key + '>').join('');
        const raw = format === 'XML'
          ? '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><' + tag + '><Header>' + xml(header) + '</Header><' + code + '>' + xml(data) + '</' + code + '></' + tag + '></soap:Body></soap:Envelope>'
          : JSON.stringify({ header, [code]: data });
        emit({ request, kind, caller, service, code, sender, receiver, status: outbound ? undefined : status,
          statusMessage: outbound ? undefined : data.description,
          clientUrl: outbound && !root ? 'https://' + service.replaceAll(' ', '').toLowerCase() + '.example.test/services/' + operation : undefined,
          payload: { format, raw } }, offset + (outbound ? 0 : length));
      }
    }
    call('Gateway', name, 0, ms, 'XML', true);
    const payment = name === 'PaymentAdd';
    if (payment) {
      call('Fraud Engine', 'RiskCheck', 12, 42, 'JSON');
      call('Wallet', 'DebitAdd', 68, 128, 'XML');
      call('Switch', 'PmtAdv', 215, 86, 'JSON');
    } else {
      call(n % 2 ? 'Wallet' : 'Switch', name, 14, ms - 42, n % 3 ? 'JSON' : 'XML');
    }
    if (state === 'error') emit({ kind: 'exception', request: id, service: 'Gateway', code: 'ServiceUnavailableException', exceptionId: uuid(), site: 'MessageProcessor.java:84' }, ms - 3);
    for (const [key, value] of [['ConnectionMode', 'ASYNC'], ['GlobalEnabled', 'true'], ['ActionType', 'VALIDATE'], ['RetryLimit', '3']]) {
      emit({ kind: 'config', name: key, value, request: id, component: payment ? 'FraudEngine' : 'Gateway',
        description: payment ? 'execute FraudEngine Configuration' : 'Gateway configuration' }, 4);
    }
    for (const [key, value] of [['Channel code', 'MOBILE'], ['Bank account type code', 'SDA'], ['BTC (source retrieval)', '5859']]) {
      emit({ kind: 'config', category: 'Observed context', name: key, value, inferred: true, request: id }, 2);
    }
  }
  // Build the sample source in file order so the log view and evidence
  // links refer to the same lines, just as they do for an imported file.
  const lines = [];
  for (const e of events.sort((a, b) => a.time - b.time)) {
    const stamp = '[12/17/26 ' + time(e.time) + ' GMT' + new Date(e.time).toTimeString().slice(12, 17) + '] ';
    const component = e.kind === 'config' ? e.component : e.service;
    const name = ({
      'Fraud Engine': 'FraudEngineValidationTask', FraudEngine: 'FraudEngineValidationTask',
      Wallet: 'WalletWebServiceClientConnector', Switch: 'SwitchWebServiceClientConnector',
      Gateway: 'GatewayFacade'
    })[component] || 'RequestValidationTask';
    const method = name.endsWith('Task') ? 'execute' : name.endsWith('Connector') ? 'sendMessage' : 'process';
    const head = level => stamp + e.thread + '  ' + name + ' ' + level + ' ' + name + ' ' + method + ' ';
    e.line = lines.length + 1;
    if (e.kind === 'config') {
      lines.push(head('FINE') + (e.description || e.category) + ' ' + e.name + '=' + e.value);
    } else if (e.kind === 'exception') {
      lines.push(head('SEVERE') + e.code + ' Exception UID: ' + e.exceptionId);
    } else {
      const request = e.kind === 'request';
      const direction = e.caller === 'Client' ? (request ? 'received by' : 'sent by') : (request ? 'sent to' : 'received from');
      if (e.clientUrl) {
        e.urlLine = lines.length + 1;
        lines.push(head('FINE') + 'Message sent to ' + e.service + ' URL: ' + e.clientUrl);
      }
      lines.push(head('INFO'), 'Message ' + direction + ' ' + e.service + ':');
      e.routeLine = lines.length;
      e.line = lines.length + 1;
      lines.push((request ? 'Request' : 'Response') + ' Message Business Info: Msg Code: ' + e.code +
        ', Request UID: ' + e.request + ', Async UID: ' + e.async + (request ? '' : ', Status code: (' + e.status + ') ' + e.statusMessage));
      e.payload.line = lines.length + 1;
      lines.push(head('FINE') + 'Payload: ' + e.payload.raw);
    }
  }
  const flows = groupEvents(events);
  for (const flow of flows) {
    const items = flow.events;
    const first = items[0].refs[0].line - 2;
    const last = items.at(-1);
    const end = last.payload?.line || last.refs[0].line;
    flow.logRanges = [{ source, ranges: [{ line: first, last: end }] }];
  }
  const readLog = (index, flowIndex) => {
    const range = flows[flowIndex]?.logRanges[index]?.ranges[0];
    return range ? lines.slice(range.line - 1, range.last).join('\n') + '\n' : null;
  };
  return { flows, files: [source], sample: true, stats: {}, bodies: indexBodies(flows), readLog };
}
