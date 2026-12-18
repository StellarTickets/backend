import { IsIn } from 'class-validator';
import { IsStellarPublicKey } from '../../common/decorators/is-stellar-public-key.decorator';
import { STELLAR_PROOF_PURPOSES } from '../../common/stellar-proof';

/**
 * Request body for `POST /users/me/stellar-challenge`.
 *
 * The server responds with a one-time challenge message and an `expiresAt`
 * timestamp (5 minutes from now). The client must sign the message with the
 * Stellar account's private key (SEP-53 format) and submit it via the
 * corresponding confirm endpoint before the challenge expires. Expired or
 * already-used challenges are rejected with HTTP 400.
 */
export class StellarChallengeDto {
  @IsStellarPublicKey()
  stellarPublicKey!: string;

  @IsIn(STELLAR_PROOF_PURPOSES)
  purpose!: string;
}
