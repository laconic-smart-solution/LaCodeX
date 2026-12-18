/** Raised when the authorize server still needs the email verification code. */
export class SsoOtpRequired extends Error {
  readonly email: string;

  constructor(email: string) {
    super('Enter the verification code sent to your email.');
    this.email = email;
  }
}
