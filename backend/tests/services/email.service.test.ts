import { inspect } from 'node:util';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmailService } from '../../src/services/email.service.ts';

const { mockSendMail, mockCreateTransport } = vi.hoisted(() => {
  const mockSendMail = vi.fn();
  const mockCreateTransport = vi.fn((_config: unknown) => ({ sendMail: mockSendMail }));
  return { mockSendMail, mockCreateTransport };
});
vi.mock('nodemailer', () => ({
  default: {
    createTransport: (config: unknown) => mockCreateTransport(config),
  },
}));

describe('EmailService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendMail.mockResolvedValue(undefined);
  });

  it('should create transporter when host, user, and pass are provided', () => {
    mockCreateTransport.mockClear();

    new EmailService({
      host: 'smtp.example.com',
      port: 587,
      user: 'u',
      pass: 'p',
      from: 'from@example.com',
      to: 'to@example.com',
    });

    expect(mockCreateTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: { user: 'u', pass: 'p' },
    });
  });

  it('should not create transporter when host, user, or pass is missing', () => {
    mockCreateTransport.mockClear();

    new EmailService({ host: 'h', user: 'u' }); // no pass

    expect(mockCreateTransport).not.toHaveBeenCalled();
  });

  it('should not call sendMail when transporter is null (sendNewLawEmail)', async () => {
    const service = new EmailService({});
    await service.sendNewLawEmail({
      id: 1,
      title: 'T',
      text: 't',
      author: 'A',
      email: 'e@e.com',
    });
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('should call sendMail with correct options when sendNewLawEmail and transporter set', async () => {
    const service = new EmailService({
      host: 'h',
      user: 'u',
      pass: 'p',
      from: 'from@example.com',
      to: 'to@example.com',
    });

    await service.sendNewLawEmail({
      id: 42,
      title: 'A Law',
      text: 'The law text',
      author: 'Author',
      email: 'author@example.com',
    });

    expect(mockSendMail).toHaveBeenCalledTimes(1);
    const [opts] = mockSendMail.mock.calls[0];
    expect(opts.from).toBe('from@example.com');
    expect(opts.to).toBe('to@example.com');
    expect(opts.subject).toContain('42');
    expect(typeof opts.text).toBe('string');
    expect(typeof opts.html).toBe('string');
  });

  it('names the law a corollary belongs to in the subject and the body', async () => {
    const service = new EmailService({ host: 'h', user: 'u', pass: 'p', from: 'from@example.com', to: 'to@example.com' });
    await service.sendNewLawEmail({ id: 77, title: null, text: 'A corollary text', author: null, email: null, corollaryOf: { id: 5, text: 'The parent law' } });
    const [opts] = mockSendMail.mock.calls[0];
    expect(opts.subject).toContain('Corollary');
    expect(opts.subject).toContain('77');
    expect(opts.subject).toContain('for law 5');
    expect(opts.text).toContain('The parent law');
    expect(opts.html).toContain('The parent law');
  });

  it('should not throw when sendNewLawEmail sendMail rejects', async () => {
    mockSendMail.mockRejectedValueOnce(new Error('SMTP error'));
    const service = new EmailService({
      host: 'h',
      user: 'u',
      pass: 'p',
    });

    await expect(
      service.sendNewLawEmail({
        id: 1,
        title: 'T',
        text: 't',
        author: 'A',
        email: 'e@e.com',
      })
    ).resolves.toBeUndefined();
  });

  it('should throw when sendCalculationEmail and transporter is null', async () => {
    const service = new EmailService({});

    await expect(
      service.sendCalculationEmail({
        to: 't@t.com',
        taskDescription: 'Task',
        senderName: 'S',
        senderEmail: 's@s.com',
        recipientName: 'R',
        urgency: 'high',
        complexity: 'low',
        importance: 'high',
        skill: 'none',
        frequency: 'rare',
        probability: 0.5,
        interpretation: 'Maybe',
      })
    ).rejects.toThrow('Email service not configured');
  });

  it('should call sendMail and return { success: true } when sendCalculationEmail with transporter', async () => {
    const service = new EmailService({
      host: 'h',
      user: 'u',
      pass: 'p',
      from: 'noreply@example.com',
      to: 'admin@example.com',
    });

    const result = await service.sendCalculationEmail({
      to: 'recipient@example.com',
      taskDescription: 'Task',
      senderName: 'Sender',
      senderEmail: 'sender@example.com',
      recipientName: 'Recipient',
      urgency: 'high',
      complexity: 'medium',
      importance: 'high',
      skill: 'low',
      frequency: 'often',
      probability: 0.75,
      interpretation: 'Likely',
    });

    expect(result).toEqual({ success: true });
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    const [opts] = mockSendMail.mock.calls[0];
    expect(opts.to).toBe('recipient@example.com');
    expect(opts.bcc).toBe('admin@example.com');
    expect(opts.from).toBe('noreply@example.com');
    expect(opts.subject).toBeDefined();
    expect(opts.text).toBeDefined();
    expect(opts.html).toBeDefined();
  });

  it('should throw with message and cause when sendCalculationEmail sendMail rejects', async () => {
    mockSendMail.mockRejectedValueOnce(new Error('Network error'));
    const service = new EmailService({
      host: 'h',
      user: 'u',
      pass: 'p',
    });

    await expect(
      service.sendCalculationEmail({
        to: 't@t.com',
        taskDescription: 'T',
        senderName: 'S',
        senderEmail: 's@s.com',
        recipientName: 'R',
        urgency: 'u',
        complexity: 'c',
        importance: 'i',
        skill: 'sk',
        frequency: 'f',
        probability: 0.5,
        interpretation: 'i',
      })
    ).rejects.toThrow(/Failed to send calculation email/);

    try {
      await service.sendCalculationEmail({
        to: 't@t.com',
        taskDescription: 'T',
        senderName: 'S',
        senderEmail: 's@s.com',
        recipientName: 'R',
        urgency: 'u',
        complexity: 'c',
        importance: 'i',
        skill: 'sk',
        frequency: 'f',
        probability: 0.5,
        interpretation: 'i',
      });
    } catch (e: any) {
      expect(e.cause).toEqual(expect.any(Error));
      expect(e.cause.message).toBe('Network error');
    }
  });

  it('should use String(error) when sendCalculationEmail sendMail rejects with non-Error', async () => {
    mockSendMail.mockRejectedValueOnce('plain string rejection');
    const service = new EmailService({
      host: 'h',
      user: 'u',
      pass: 'p',
    });

    await expect(
      service.sendCalculationEmail({
        to: 't@t.com',
        taskDescription: 'T',
        senderName: 'S',
        senderEmail: 's@s.com',
        recipientName: 'R',
        urgency: 'u',
        complexity: 'c',
        importance: 'i',
        skill: 'sk',
        frequency: 'f',
        probability: 0.5,
        interpretation: 'i',
      })
    ).rejects.toThrow(/Failed to send calculation email.*plain string rejection/);
  });

  describe('sendLawApprovedEmail', () => {
    const law = { id: 9, title: 'T', text: 'A law of enough length', name: 'Ann' };

    it('reports configuration state', () => {
      expect(new EmailService({}).isConfigured()).toBe(false);
      expect(new EmailService({ host: 'h', user: 'u', pass: 'p' }).isConfigured()).toBe(true);
      expect(new EmailService({ host: 'h', user: 'u' }).isConfigured()).toBe(false);
    });

    it('does nothing and reports a skip without SMTP', async () => {
      await expect(new EmailService({}).sendLawApprovedEmail('a@b.co', law)).resolves.toEqual({ status: 'skipped', reason: 'not_configured' });
      expect(mockSendMail).not.toHaveBeenCalled();
    });

    it('sends a thank-you to a single plain recipient with production links and logs only the law id', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const service = new EmailService({ host: 'h', user: 'u', pass: 'p', from: 'from@example.com', to: 'admin@example.com' });
      await expect(service.sendLawApprovedEmail('ann@example.com', law)).resolves.toEqual({ status: 'sent' });

      const [opts] = mockSendMail.mock.calls[0];
      expect(opts).toMatchObject({ from: 'from@example.com', to: { name: '', address: 'ann@example.com' }, subject: 'Your Murphy\'s Law is now published' });
      expect(opts.bcc).toBeUndefined();
      expect(opts.text).toContain('https://murphys-laws.com/law/9');
      expect(opts.text).toContain('You received this because this email address was given when submitting law #9');
      expect(opts.html).toContain('A law of enough length');
      expect(logSpy).toHaveBeenCalledWith('Thank-you email sent for law ID 9');
      logSpy.mockRestore();
    });

    it('logs only the law id and error codes when sending fails, never the address or SMTP text', async () => {
      const smtpError = Object.assign(new Error('550 5.1.1 <ann@example.com> Recipient address rejected'), {
        code: 'EENVELOPE',
        responseCode: 550,
        response: '550 5.1.1 <ann@example.com> Recipient address rejected',
        rejected: ['ann@example.com'],
        command: 'RCPT TO',
      });
      mockSendMail.mockRejectedValueOnce(smtpError);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const service = new EmailService({ host: 'h', user: 'u', pass: 'p' });

      await expect(service.sendLawApprovedEmail('ann@example.com', law)).resolves.toEqual({ status: 'failed' });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = errorSpy.mock.calls[0].map((arg) => inspect(arg, { depth: 5 })).join(' ');
      expect(logged).toContain('law ID 9');
      expect(logged).toContain('EENVELOPE');
      expect(logged).toContain('550');
      expect(logged).not.toContain('ann@example.com');
      errorSpy.mockRestore();
    });

    it('copes with failures that carry no error details', async () => {
      mockSendMail.mockRejectedValueOnce(undefined);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const service = new EmailService({ host: 'h', user: 'u', pass: 'p' });
      await expect(service.sendLawApprovedEmail('ann@example.com', law)).resolves.toEqual({ status: 'failed' });
      expect(errorSpy).toHaveBeenCalledWith('Failed to send thank-you email for law ID 9 (code: unknown, response: none)');
      errorSpy.mockRestore();
    });
  });

  describe('daily subscription emails', () => {
    const configured = () => new EmailService({ host: 'h', port: 587, user: 'u', pass: 'p', from: 'from@example.com', to: 'to@example.com' });
    const unconfigured = () => new EmailService({});

    it('sends the confirmation to the subscriber', async () => {
      expect(await configured().sendSubscriptionConfirmationEmail('ann@example.com', 'https://x/c?token=1')).toBe(true);
      expect(mockSendMail).toHaveBeenCalledWith(expect.objectContaining({ from: 'from@example.com', to: { name: '', address: 'ann@example.com' } }));
      expect(mockSendMail.mock.calls[0][0].text).toContain('https://x/c?token=1');
    });

    it('sends the daily law with one-click unsubscribe headers', async () => {
      expect(await configured().sendDailyLawEmail('ann@example.com', { id: 3, title: 'T', text: 'Law' }, 'https://x/u?token=1')).toBe(true);
      const mail = mockSendMail.mock.calls[0][0];
      expect(mail.subject).toBe('Law of the Day: T');
      expect(mail.headers).toEqual({ 'List-Unsubscribe': '<https://x/u?token=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
      expect(mail.html).toContain('/law/3');
    });

    it('returns false without sending when SMTP is not configured', async () => {
      expect(await unconfigured().sendSubscriptionConfirmationEmail('a@example.com', 'u')).toBe(false);
      expect(await unconfigured().sendDailyLawEmail('a@example.com', { id: 1, text: 'x' }, 'u')).toBe(false);
      expect(mockSendMail).not.toHaveBeenCalled();
    });

    it('returns false and logs only error codes, never the address, when sending fails', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockSendMail.mockRejectedValueOnce(Object.assign(new Error('550 ann@example.com rejected'), { code: 'EENVELOPE', responseCode: 550 }));
      expect(await configured().sendSubscriptionConfirmationEmail('ann@example.com', 'u')).toBe(false);
      mockSendMail.mockRejectedValueOnce(undefined);
      expect(await configured().sendDailyLawEmail('ann@example.com', { id: 1, text: 'x' }, 'u')).toBe(false);
      const output = logged.mock.calls.map((call) => call.join(' ')).join('\n');
      expect(output).toContain('code: EENVELOPE, response: 550');
      expect(output).toContain('code: unknown, response: none');
      expect(output).not.toContain('ann@example.com');
      logged.mockRestore();
    });
  });

  describe('sendSourceSuggestionEmail', () => {
    const configured = () => new EmailService({ host: 'h', port: 587, user: 'u', pass: 'p', from: 'from@example.com', to: 'to@example.com' });
    const suggestion = {
      lawId: 7,
      lawTitle: "Murphy's Law",
      lawText: 'Anything that can go wrong will go wrong.',
      note: 'First printed in a 1952 newsletter.',
      sourceUrl: 'https://example.com/newsletter',
      email: 'ann@example.com',
    };

    it('sends the moderator the note with the law named, and the visitor as Reply-To', async () => {
      expect(await configured().sendSourceSuggestionEmail(suggestion)).toBe(true);
      const mail = mockSendMail.mock.calls[0][0];
      expect(mail.from).toBe('from@example.com');
      expect(mail.to).toBe('to@example.com');
      expect(mail.replyTo).toEqual({ name: '', address: 'ann@example.com' });
      expect(mail.subject).toBe('Source suggestion for law 7');
      expect(mail.text).toContain('Law ID: 7');
      expect(mail.text).toContain('Law page: https://murphys-laws.com/law/7');
      expect(mail.text).toContain("Title: Murphy's Law");
      expect(mail.text).toContain('Text: Anything that can go wrong will go wrong.');
      expect(mail.text).toContain('Note: First printed in a 1952 newsletter.');
      expect(mail.text).toContain('Source link: https://example.com/newsletter');
      expect(mail.text).toContain('Email: ann@example.com');
    });

    it('says what was left out, and sets no Reply-To without an address', async () => {
      expect(await configured().sendSourceSuggestionEmail({ ...suggestion, lawTitle: null, sourceUrl: null, email: null })).toBe(true);
      const mail = mockSendMail.mock.calls[0][0];
      expect(mail).not.toHaveProperty('replyTo');
      expect(mail.text).toContain('Title: (no title)');
      expect(mail.text).toContain('Source link: Not provided');
      expect(mail.text).toContain('Email: Not provided');
    });

    it('returns false without sending when SMTP is not configured', async () => {
      expect(await new EmailService({}).sendSourceSuggestionEmail(suggestion)).toBe(false);
      expect(mockSendMail).not.toHaveBeenCalled();
    });

    it('returns false and logs only error codes, never the address, when sending fails', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockSendMail.mockRejectedValueOnce(Object.assign(new Error('550 ann@example.com rejected'), { code: 'EENVELOPE', responseCode: 550 }));
      expect(await configured().sendSourceSuggestionEmail(suggestion)).toBe(false);
      const output = logged.mock.calls.map((call) => call.join(' ')).join('\n');
      expect(output).toContain('Failed to send source suggestion email (code: EENVELOPE, response: 550)');
      expect(output).not.toContain('ann@example.com');
      logged.mockRestore();
    });
  });
});
