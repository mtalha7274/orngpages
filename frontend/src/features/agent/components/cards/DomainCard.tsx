import type { DnsRecord } from '@repo/shared/agent';
import { Link } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const tone: Record<'PENDING' | 'VERIFIED' | 'FAILED', StatusTone> = {
  PENDING: 'warning',
  VERIFIED: 'success',
  FAILED: 'danger',
};

/** Domain status plus a mini DNS records table (F7.7.4). */
export function DomainCard({
  hostname,
  status,
  records,
  guideUrl,
}: {
  hostname: string;
  status: 'PENDING' | 'VERIFIED' | 'FAILED';
  records: DnsRecord[];
  guideUrl: string | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          {hostname}
          <StatusPill tone={tone[status]} pulse={status === 'PENDING'}>
            {status === 'VERIFIED'
              ? 'Live'
              : status === 'PENDING'
                ? 'Checking…'
                : 'Needs attention'}
          </StatusPill>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {records.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Value</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((record) => (
                <TableRow key={`${record.type}-${record.name}`}>
                  <TableCell>{record.type}</TableCell>
                  <TableCell className="font-mono text-xs">{record.name}</TableCell>
                  <TableCell className="max-w-40 truncate font-mono text-xs">
                    {record.value}
                  </TableCell>
                  <TableCell>
                    <CopyButton value={record.value} variant="ghost" size="sm" />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {guideUrl && (
          <Button asChild variant="link" className="self-start px-0">
            <Link to={guideUrl}>Open setup guide</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
