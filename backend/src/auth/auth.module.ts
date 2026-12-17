import { Body, Controller, Get, HttpCode, Module, Post, Req } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AuthService } from './auth.service';
import { AuthedRequest, AuthUser, CurrentUser, Public } from '../common/auth-context';
import { ZodPipe } from '../common/validation';
import { env } from '../config/env';

const loginSchema = z.object({
  /** Email or username. */
  email: z.string().trim().min(1).max(191),
  password: z.string().min(1).max(200),
  deviceName: z.string().max(120).optional(),
});
const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });
/** At least 8 characters (any characters, @ included). */
export const passwordPolicy = z.string().min(8, 'Password must have at least 8 characters').max(200);
const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: passwordPolicy });

function clientInfo(req: AuthedRequest, deviceName?: string) {
  return { ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null, deviceName: deviceName ?? null };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: () => env().LOGIN_RATE_LIMIT_PER_MIN, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Req() req: AuthedRequest) {
    return this.auth.login(body.email, body.password, clientInfo(req, body.deviceName));
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodPipe(refreshSchema)) body: z.infer<typeof refreshSchema>, @Req() req: AuthedRequest) {
    return this.auth.refresh(body.refreshToken, clientInfo(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body(new ZodPipe(refreshSchema)) body: z.infer<typeof refreshSchema>) {
    await this.auth.logout(body.refreshToken);
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const { user: u, roles, permissions, driverId } = await this.auth.loadAuthorization(user.id);
    return { id: u.id, email: u.email, username: u.username, displayName: u.displayName, roles, permissions, driverId, mustChangePassword: u.mustChangePassword };
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(@CurrentUser() user: AuthUser, @Body(new ZodPipe(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>) {
    await this.auth.changePassword(user.id, body.currentPassword, body.newPassword);
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({ secret: env().JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } }),
    }),
  ],
  providers: [AuthService],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
