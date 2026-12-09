import { Check } from 'lucide-react';
import { useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';

/** Paywall card from a `payment_required` card event (F7.7.5). */
export function PaymentRequiredCard({
  priceLabel,
  features,
}: {
  priceLabel: string;
  features: string[];
}) {
  const navigate = useNavigate();
  const { projectId } = useParams();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{priceLabel}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
          {features.map((feature) => (
            <li key={feature} className="flex items-center gap-2">
              <Check aria-hidden className="size-3.5 text-success" />
              {feature}
            </li>
          ))}
        </ul>
      </CardContent>
      <CardFooter>
        <Button
          className="w-full"
          onClick={() =>
            void navigate(
              `/billing?checkout=start&resume=publish${projectId ? `&projectId=${projectId}` : ''}`,
            )
          }
        >
          Subscribe & publish
        </Button>
      </CardFooter>
    </Card>
  );
}
